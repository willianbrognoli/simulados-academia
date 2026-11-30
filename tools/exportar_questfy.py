"""Exporta as questoes aprovadas do banco da Academia para o questfy-analyser.

Gera um JSON por caderno em <repo questfy-analyser>/academia-gcm/, no contrato
de importacao do Questfy (source / raw_files / questions), com campos extras
(support_text, comment etc.) que o importador do Questfy ignora.

Uso (PowerShell):
  $env:ADMIN_TOKEN = '<token>'
  python tools/exportar_questfy.py --repo C:/Users/Willian/Desktop/questfy-analyser

O token vem so da variavel de ambiente; nunca vai para arquivo.
"""
from __future__ import annotations

import argparse
import collections
import json
import os
import re
import sys
import unicodedata
import urllib.request
from pathlib import Path

API = os.environ.get("SIMULADOS_URL", "https://simulados.academiadepolicia.com.br")
PASTA = "academia-gcm"
ORIGEM: dict[str, list] = {}  # concurso -> [cargo, orgao], opcional (--origem)
TIPOS = {"ME4": ("multiple_choice_4", 4), "ME5": ("multiple_choice_5", 5), "CE": ("true_false", 0)}


def baixar(token: str) -> list[dict]:
    itens, off = [], 0
    while True:
        url = f"{API}/api/admin/itens?status=aprovada&limite=500&offset={off}"
        req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"})
        with urllib.request.urlopen(req, timeout=120) as r:
            dados = json.load(r)
        itens += dados["itens"]
        off += 500
        print(f"  {len(itens)}/{dados['total']}", file=sys.stderr)
        if off >= dados["total"]:
            return itens


def slug(txt: str) -> str:
    txt = unicodedata.normalize("NFKD", txt or "")
    txt = "".join(c for c in txt if not unicodedata.combining(c)).lower()
    return re.sub(r"[^a-z0-9]+", "-", txt).strip("-")


def questao(it: dict) -> tuple[dict | None, str | None]:
    tipo = TIPOS.get(it["formato"])
    if not tipo:
        return None, f"formato {it['formato']}"
    qtype, n_alt = tipo
    gab = (it.get("gabarito") or "").strip()
    alts = it.get("alternativas") or {}
    if qtype == "true_false":
        alternativas = []
        answer = {"C": "true", "E": "false"}.get(gab, "*")
    else:
        alternativas = [{"label": k, "text": str(v).strip()} for k, v in sorted(alts.items())]
        if len(alternativas) != n_alt:
            return None, f"{len(alternativas)} alternativas em {it['formato']}"
        if any(not a["text"] for a in alternativas):
            return None, "alternativa vazia"
        answer = gab if gab in alts else "*"
    if not (it.get("materia") and it.get("tema")):
        return None, "sem materia/tema"
    q = {
        "external_id": "ACADEMIA-" + it["codigo"].upper(),
        "number": it.get("numero_original") or 0,
        "statement": it["enunciado"].strip(),
        "question_type": qtype,
        "alternatives": alternativas,
        "answer": answer,
        "subject_id": None,
        "subject": it["materia"],
        "topic_id": None,
        "topic": it["tema"],
        "annulled": answer == "*",
        "status": "ready",
        "warnings": [],
        # extras: o importador do Questfy ignora; preservam o que a Academia tem
        "support_text": it.get("texto_base"),
        "comment": it.get("comentario"),
        "comment_status": it.get("comentario_status"),
        "answer_source": it.get("gabarito_fonte"),
        "subtopic": it.get("subtema"),
        "laws": it.get("leis_citadas") or [],
        "scope": it.get("escopo"),
        "scope_local": it.get("escopo_local"),
        "media": it.get("midia") or [],
        "academia_code": it["codigo"],
    }
    return q, None


def montar(itens: list[dict]) -> tuple[dict[str, dict], list[str]]:
    grupos: dict[tuple, list] = collections.defaultdict(list)
    for it in itens:
        grupos[(it["concurso"], it.get("caderno") or "")].append(it)
    arquivos, pulos = {}, []
    for (conc, cad), lst in sorted(grupos.items()):
        a = lst[0]
        # cargo/orgao: API (versao nova) > mapa local de extracao > padrao do banco (so Guarda Municipal)
        loc = ORIGEM.get(conc) or [None, None]
        cargo = a.get("cargo") or loc[0] or "Guarda Municipal"
        mun, uf, ano = a.get("municipio") or "", (a.get("uf") or "").upper(), a.get("ano")
        org = a.get("orgao") or loc[1] or (f"Prefeitura Municipal de {mun}" if mun else conc)
        qs = []
        for it in sorted(lst, key=lambda x: (x.get("numero_original") or 0, x["codigo"])):
            q, erro = questao(it)
            if erro:
                pulos.append(f"{it['codigo']}: {erro}")
            else:
                qs.append(q)
        if not qs:
            continue
        vistos = collections.Counter(q["number"] for q in qs)
        if any(q["number"] == 0 or vistos[q["number"]] > 1 for q in qs):
            # o contrato exige numero unico por arquivo
            for i, q in enumerate(qs, 1):
                q["warnings"].append(f"numero original {q['number'] or 'ausente'}; renumerada para {i}")
                q["number"] = i
        nome = conc + (f"-{slug(cad)}" if cad else "")
        arquivos[nome] = {
            "source": {
                "board": a.get("banca") or "Nao informada",
                "organization": org,
                "exam_name": f"{cargo} - {mun}/{uf} {ano}" if mun else f"{cargo} {ano}",
                "role": cargo + (f" - caderno {cad}" if cad else ""),
                "year": ano,
                "sphere": "municipal",
                "uf": uf or None,
                "source_url": a.get("link_origem"),
            },
            "raw_files": [],
            "questions": qs,
            "academia": {"concurso": conc, "caderno": cad, "arquivo": a.get("arquivo")},
        }
    return arquivos, pulos


def validar(repo: Path, arquivos: dict[str, dict]) -> list[str]:
    sys.path.insert(0, str(repo / "src"))
    from questfy_analyser.models import Alternative, AnalysisResult, Question, SourceMetadata, ValidationReport
    from questfy_analyser.validation import validate_for_import

    erros = []
    campos = set(Question.__dataclass_fields__) - {"alternatives"}
    for nome, d in arquivos.items():
        qs = [Question(**{k: v for k, v in q.items() if k in campos},
                       alternatives=[Alternative(**x) for x in q["alternatives"]]) for q in d["questions"]]
        res = AnalysisResult(SourceMetadata(**d["source"]), [], qs, ValidationReport(len(qs), len(qs)))
        try:
            validate_for_import(res)
        except ValueError as e:
            erros.append(f"{nome}: {e}")
    return erros


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", required=True, help="clone local do questfy/questfy-analyser")
    ap.add_argument("--json-cache", help="usar itens ja baixados (lista JSON) em vez da API")
    ap.add_argument("--salvar-cache", help="grava os itens baixados neste arquivo")
    ap.add_argument("--origem", help="JSON {concurso: [cargo, orgao]} montado dos arquivos de extracao")
    args = ap.parse_args()
    if args.origem:
        ORIGEM.update(json.loads(Path(args.origem).read_text(encoding="utf-8")))
    repo = Path(args.repo)
    if args.json_cache:
        itens = json.loads(Path(args.json_cache).read_text(encoding="utf-8"))
    else:
        token = os.environ.get("ADMIN_TOKEN") or sys.exit("defina ADMIN_TOKEN")
        itens = baixar(token)
        if args.salvar_cache:
            Path(args.salvar_cache).write_text(json.dumps(itens, ensure_ascii=False), encoding="utf-8")
    arquivos, pulos = montar(itens)
    erros = validar(repo, arquivos)
    if erros:
        print("\n".join(erros[:50]))
        sys.exit(f"{len(erros)} arquivos nao passam no contrato do Questfy; nada foi gravado.")
    destino = repo / PASTA
    destino.mkdir(exist_ok=True)
    velhos = {p.stem for p in destino.glob("*.json") if p.name != "index.json"}
    for nome, d in arquivos.items():
        (destino / f"{nome}.json").write_text(json.dumps(d, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    for nome in velhos - set(arquivos):
        (destino / f"{nome}.json").unlink()
    todas = [q for d in arquivos.values() for q in d["questions"]]
    indice = {
        "origem": "Academia de Policia - banco de simulados de Guarda Municipal",
        "questoes": len(todas),
        "arquivos": len(arquivos),
        "com_comentario": sum(1 for q in todas if q["comment"]),
        "com_texto_de_apoio": sum(1 for q in todas if q["support_text"]),
        "anuladas": sum(1 for q in todas if q["annulled"]),
        "por_tipo": dict(collections.Counter(q["question_type"] for q in todas)),
        "por_materia": dict(collections.Counter(q["subject"] for q in todas).most_common()),
        "nao_exportadas": sorted(pulos),
    }
    (destino / "index.json").write_text(json.dumps(indice, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{len(todas)} questoes em {len(arquivos)} arquivos; apagados {len(velhos - set(arquivos))}; puladas {len(pulos)}")


if __name__ == "__main__":
    main()
