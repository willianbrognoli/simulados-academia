'use strict';
// Oferta de cursos da Academia nos simulados.
// sincronizar(): lê o site academiadepolicia.com.br sozinho (vitrine /cursos + páginas publicadas
//   "preparacao-tatica-guarda-municipal-de-<cidade>-<uf>") e guarda em cursos_academia. Curso novo no site
//   aparece aqui sem cadastro; curso que sai da vitrine deixa de ser oferecido.
// escolher(): decide qual curso oferecer a partir da cidade/estado do simulado e do histórico do aluno.

const SITE = (process.env.SITE_ACADEMIA || 'https://academiadepolicia.com.br').replace(/\/+$/, '');
const PADRAO = /preparacao-tatica-guarda-(?:civil-)?municipal-de-([a-z0-9-]+?)-([a-z]{2})(?=\/|$)/;
const UA = 'SimuladosAcademia/1.0 (+sincronizacao de cursos)';

const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const UFS = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));

async function baixar(url, ms = 20000) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/json' }, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.text();
}

const entidades = s => String(s || '').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');
const meta = (html, prop) => {
  const m = html.match(new RegExp(`<meta[^>]+(?:property|name)="${prop}"[^>]+content="([^"]*)"`, 'i'))
    || html.match(new RegExp(`<meta[^>]+content="([^"]*)"[^>]+(?:property|name)="${prop}"`, 'i'));
  return m ? entidades(m[1]).trim() : null;
};
const numero = s => (s == null ? null : Number(String(s).replace(/\./g, '').replace(',', '.')) || null);

// "preparacao-tatica-guarda-municipal-de-angra-dos-reis-rj" -> { slug, cidadeSlug: 'angra-dos-reis', uf: 'RJ' }
function lerSlug(urlOuSlug) {
  const m = String(urlOuSlug).toLowerCase().match(PADRAO);
  if (!m || !UFS.has(m[2].toUpperCase())) return null;
  return { slug: m[0], cidadeSlug: m[1], uf: m[2].toUpperCase() };
}
const titulo = s => s.split('-').map((p, i) => (i && ['de', 'da', 'do', 'das', 'dos', 'e'].includes(p) ? p : p[0].toUpperCase() + p.slice(1))).join(' ');

// Dados de uma página de curso: título, cidade com acento, descrição, imagem e preço (das tags og: da página).
function lerPagina(html, base) {
  const ogTit = meta(html, 'og:title') || (html.match(/<title>([^<]*)<\/title>/i) || [])[1] || '';
  const desc = meta(html, 'og:description') || meta(html, 'description') || '';
  const img = meta(html, 'og:image');
  // cidade com acento: rótulo da vitrine ("GCM Florianópolis") ou título da página ("... GCM Campinas: edital")
  const confere = s => s && norm(s) === norm(titulo(base.cidadeSlug));
  const rot = base.rotulo && base.rotulo.match(/^(G(?:C)?M)\s+(.+)$/);
  const mc = entidades(ogTit).match(/\bG(?:C)?M\s+([^:|–-]+?)\s*(?:[:|–-]|$)/);
  const cidade = rot && confere(rot[2]) ? rot[2].trim() : mc && confere(mc[1]) ? mc[1].trim() : titulo(base.cidadeSlug);
  const sigla = rot ? rot[1] : (/\bGM\b/.test(ogTit) && !/\bGCM\b/.test(ogTit) ? 'GM' : 'GCM');
  const texto = `${desc} ${html.replace(/<[^>]+>/g, ' ')}`;
  const pix = texto.match(/R\$\s?([\d.]+(?:,\d{2})?)\s*(?:no|à vista no|via)\s*PIX/i);
  const parc = texto.match(/(\d{1,2})\s?x\s*(?:de\s*)?R\$\s?([\d.]+,\d{2})/i);
  return {
    cidade,
    titulo: `Preparação Tática ${sigla} ${cidade}`,
    descricao: desc.slice(0, 400) || null,
    imagem: img && /^https:\/\//.test(img) ? img : null,
    preco_pix: pix ? numero(pix[1]) : null,
    parcelas: parc ? Number(parc[1]) : null,
    valor_parcela: parc ? numero(parc[2]) : null,
  };
}

let sincronizando = null;
async function sincronizar(pool, log = console) {
  if (sincronizando) return sincronizando;
  sincronizando = (async () => {
    const vitrine = new Map(), publicadas = new Map();
    // 1) vitrine: links de preparação tática na página /cursos (lista os cursos à venda)
    const pg = await baixar(`${SITE}/cursos/`);
    for (const m of pg.matchAll(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]{0,300}?)<\/a>/g)) {
      const s = lerSlug(m[1]);
      if (!s || !m[1].startsWith(SITE)) continue;
      // rótulo do link na vitrine, ex. "GCM Florianópolis" / "GM Toledo" (traz a cidade com acento)
      const rot = entidades(m[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
      const ant = vitrine.get(s.slug);
      vitrine.set(s.slug, { ...s, url: `${SITE}/${s.slug}/`, rotulo: (ant && ant.rotulo) || (/^G(?:C)?M\s/.test(rot) && rot.length < 60 ? rot : null) });
    }
    // 2) todas as páginas publicadas com o padrão (pega curso novo mesmo antes de entrar na vitrine)
    try {
      for (let p = 1; p <= 5; p++) {
        // a busca do WordPress não olha o slug: lista todas as páginas (são poucas) e filtra pelo padrão
        const j = JSON.parse(await baixar(`${SITE}/wp-json/wp/v2/pages?per_page=100&page=${p}&_fields=slug,link,status`));
        for (const x of j) { const s = lerSlug(x.slug); if (s && x.status === 'publish') publicadas.set(s.slug, { ...s, url: x.link || `${SITE}/${s.slug}/` }); }
        if (j.length < 100) break;
      }
    } catch (e) { log.warn && log.warn('cursos: lista de páginas indisponível:', e.message); }
    if (!vitrine.size && !publicadas.size) throw new Error('nenhum curso encontrado no site (vitrine vazia); nada foi alterado');

    const todos = new Map([...publicadas, ...vitrine]);
    const { rows: antes } = await pool.query('SELECT slug FROM cursos_academia');
    const conhecidos = new Set(antes.map(r => r.slug));
    // primeira leitura do site: páginas antigas que já estão fora da vitrine (editais encerrados) entram desligadas.
    // Daí em diante, todo curso novo publicado entra ligado por padrão.
    const primeiraLeitura = conhecidos.size === 0;
    let novos = 0, erros = 0;
    const fila = [...todos.values()];
    const trabalhar = async () => {
      for (let c; (c = fila.shift());) {
        let d;
        try { d = lerPagina(await baixar(c.url), c); } catch (e) {
          erros++;
          if (conhecidos.has(c.slug)) { // mantém os dados anteriores; só atualiza vitrine/publicação
            await pool.query('UPDATE cursos_academia SET no_site = $2, esteve_na_vitrine = esteve_na_vitrine OR $2, publicado = true, atualizado_em = now() WHERE slug = $1', [c.slug, vitrine.has(c.slug)]);
            continue;
          }
          d = { cidade: titulo(c.cidadeSlug), titulo: `Preparação Tática GCM ${titulo(c.cidadeSlug)}` };
        }
        if (!conhecidos.has(c.slug)) novos++;
        await pool.query(
          `INSERT INTO cursos_academia (slug, url, cidade, uf, titulo, descricao, imagem, preco_pix, parcelas, valor_parcela, no_site, esteve_na_vitrine, publicado, modo)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,true,$12)
           ON CONFLICT (slug) DO UPDATE SET url = EXCLUDED.url, cidade = EXCLUDED.cidade, uf = EXCLUDED.uf, titulo = EXCLUDED.titulo,
             descricao = COALESCE(EXCLUDED.descricao, cursos_academia.descricao), imagem = COALESCE(EXCLUDED.imagem, cursos_academia.imagem),
             preco_pix = COALESCE(EXCLUDED.preco_pix, cursos_academia.preco_pix), parcelas = COALESCE(EXCLUDED.parcelas, cursos_academia.parcelas),
             valor_parcela = COALESCE(EXCLUDED.valor_parcela, cursos_academia.valor_parcela), no_site = EXCLUDED.no_site,
             esteve_na_vitrine = cursos_academia.esteve_na_vitrine OR EXCLUDED.no_site, publicado = true, atualizado_em = now()`,
          [c.slug, c.url, d.cidade, c.uf, d.titulo, d.descricao || null, d.imagem || null, d.preco_pix || null, d.parcelas || null, d.valor_parcela || null,
            vitrine.has(c.slug), primeiraLeitura && !vitrine.has(c.slug) ? 'nunca' : 'auto']);
      }
    };
    await Promise.all([trabalhar(), trabalhar(), trabalhar()]);
    // o que sumiu do site deixa de ser oferecido (o registro fica para histórico)
    await pool.query('UPDATE cursos_academia SET no_site = false, publicado = false, atualizado_em = now() WHERE NOT (slug = ANY($1))', [[...todos.keys()]]);
    const res = { vitrine: vitrine.size, publicadas: publicadas.size, novos, erros, em: new Date().toISOString() };
    await pool.query(`INSERT INTO config (chave, valor) VALUES ('cursos_sync', $1) ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor`, [res]);
    log.log && log.log(`cursos: ${res.vitrine} na vitrine, ${res.publicadas} páginas, ${novos} novos, ${erros} erros`);
    return res;
  })().finally(() => { sincronizando = null; });
  return sincronizando;
}

// ---------------- configuração da oferta ----------------
const CONFIG_PADRAO = { ativo: true, sem_curso: 'vitrine', destaque: null, painel: true, resultado: true };
async function lerConfig(db) {
  const { rows } = await db.query(`SELECT valor FROM config WHERE chave = 'oferta'`);
  return { ...CONFIG_PADRAO, ...(rows[0] ? rows[0].valor : {}) };
}
async function salvarConfig(db, c) {
  const atual = await lerConfig(db);
  const novo = {
    ativo: c.ativo === undefined ? atual.ativo : !!c.ativo,
    sem_curso: ['vitrine', 'nada'].includes(c.sem_curso) ? c.sem_curso : atual.sem_curso,
    destaque: c.destaque === undefined ? atual.destaque : (c.destaque ? String(c.destaque) : null),
    painel: c.painel === undefined ? atual.painel : !!c.painel,
    resultado: c.resultado === undefined ? atual.resultado : !!c.resultado,
  };
  await db.query(`INSERT INTO config (chave, valor) VALUES ('oferta', $1) ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor`, [novo]);
  return novo;
}

// Regra de oferta (SQL): "sempre" fica ligado; "nunca" fica desligado; "auto" (padrão) liga assim que a página do curso
// é publicada e só desliga sozinho quando o curso, depois de ter estado na vitrine, sai dela (edital encerrado).
const OFERECIDO = `(c.modo = 'sempre' OR (c.modo = 'auto' AND c.publicado AND (c.no_site OR NOT c.esteve_na_vitrine)))`;

// cursos que podem ser oferecidos agora
async function elegiveis(db) {
  const { rows } = await db.query(
    `SELECT slug, url, cidade, uf, titulo, descricao, imagem, preco_pix::float AS preco_pix, parcelas, valor_parcela::float AS valor_parcela, primeiro_visto
     FROM cursos_academia c
     WHERE ${OFERECIDO}
     ORDER BY primeiro_visto DESC`);
  return rows;
}

// Contexto do aluno: cidade/estado do simulado (ou das questões) e estados do histórico, em ordem de peso.
async function contextoTentativa(db, alunoId, tentativaId) {
  const { rows } = await db.query(
    `SELECT t.id, t.ordem, s.tipo, s.meta FROM tentativas t JOIN simulados s ON s.id = t.simulado_id
     WHERE t.id = $1 AND t.aluno_id = $2 AND t.finalizada_em IS NOT NULL`, [tentativaId, alunoId]);
  const t = rows[0];
  if (!t) return null;
  const ctx = { municipio: null, uf: null };
  if (t.meta && t.meta.uf) { ctx.uf = String(t.meta.uf).toUpperCase(); ctx.municipio = t.meta.municipio || null; return ctx; }
  // simulado misto: estado (e cidade) predominantes nas questões que caíram
  const q = await db.query(
    `SELECT c.uf, c.municipio, count(*)::int AS n FROM itens i JOIN provas p ON p.id = i.prova_id JOIN concursos c ON c.id = p.concurso_id
     WHERE i.id = ANY($1) AND c.uf IS NOT NULL GROUP BY 1, 2 ORDER BY n DESC`, [t.ordem]);
  const total = t.ordem.length || 1, porUf = new Map();
  for (const r of q.rows) porUf.set(r.uf, (porUf.get(r.uf) || 0) + r.n);
  const [ufTop, nUf] = [...porUf.entries()].sort((a, b) => b[1] - a[1])[0] || [];
  if (ufTop && nUf / total >= 0.4) {
    ctx.uf = ufTop;
    const cid = q.rows.find(r => r.uf === ufTop);
    if (cid && cid.n / total >= 0.4) ctx.municipio = cid.municipio;
  }
  return ctx;
}

async function ufsHistorico(db, alunoId) {
  const { rows } = await db.query(
    `SELECT upper(s.meta->>'uf') AS uf, count(*)::int AS n, max(t.iniciada_em) AS ult
     FROM tentativas t JOIN simulados s ON s.id = t.simulado_id
     WHERE t.aluno_id = $1 AND t.finalizada_em IS NOT NULL AND s.meta ? 'uf'
     GROUP BY 1 ORDER BY n DESC, ult DESC LIMIT 5`, [alunoId]);
  return rows.map(r => r.uf).filter(Boolean);
}

// Escolhe o curso. ctx: { municipio, uf }, extras: estados em ordem de preferência (mapa do painel, histórico).
function escolher(cursos, cfg, ctx = {}, extras = []) {
  if (!cfg.ativo || !cursos.length) return null;
  if (cfg.destaque) { const d = cursos.find(c => c.slug === cfg.destaque); if (d) return { curso: d, motivo: 'destaque' }; }
  if (ctx.uf && ctx.municipio) {
    const c = cursos.find(x => x.uf === ctx.uf && norm(x.cidade) === norm(ctx.municipio));
    if (c) return { curso: c, motivo: 'cidade' };
  }
  if (ctx.uf) { const c = cursos.find(x => x.uf === ctx.uf); if (c) return { curso: c, motivo: 'estado', outros: cursos.filter(x => x.uf === ctx.uf && x !== c).length }; }
  for (const uf of extras) { const c = cursos.find(x => x.uf === uf); if (c) return { curso: c, motivo: 'historico' }; }
  if (cfg.sem_curso === 'vitrine') return { curso: cursos[0], motivo: 'vitrine', total: cursos.length };
  return null;
}

function linkComUtm(url, local, motivo, nota) {
  const u = new URL(url);
  u.searchParams.set('utm_source', 'simulados');
  u.searchParams.set('utm_medium', 'oferta');
  u.searchParams.set('utm_campaign', local);
  u.searchParams.set('utm_content', motivo + (nota != null ? `-nota${nota}` : ''));
  return u.toString();
}

module.exports = { OFERECIDO, sincronizar, lerConfig, salvarConfig, elegiveis, contextoTentativa, ufsHistorico, escolher, linkComUtm, lerSlug, lerPagina, norm, SITE };
