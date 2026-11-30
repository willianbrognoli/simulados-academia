'use strict';
// Card de oferta do curso da Academia (resultado e painel). O servidor escolhe o curso pela cidade/estado da prova
// e pelo histórico do aluno; aqui só desenhamos e registramos o clique.
const NOME_UF_OF = { AC: 'Acre', AL: 'Alagoas', AP: 'Amapá', AM: 'Amazonas', BA: 'Bahia', CE: 'Ceará', DF: 'Distrito Federal', ES: 'Espírito Santo',
  GO: 'Goiás', MA: 'Maranhão', MT: 'Mato Grosso', MS: 'Mato Grosso do Sul', MG: 'Minas Gerais', PA: 'Pará', PB: 'Paraíba', PR: 'Paraná',
  PE: 'Pernambuco', PI: 'Piauí', RJ: 'Rio de Janeiro', RN: 'Rio Grande do Norte', RS: 'Rio Grande do Sul', RO: 'Rondônia', RR: 'Roraima',
  SC: 'Santa Catarina', SP: 'São Paulo', SE: 'Sergipe', TO: 'Tocantins' };
const brl = v => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function textoOferta(o, local) {
  const c = o.curso, uf = NOME_UF_OF[c.uf] || c.uf;
  const kicker = {
    cidade: 'Preparação para esta prova',
    estado: `Edital aberto em ${uf}`,
    historico: `Edital aberto em ${uf}`,
    destaque: 'Edital aberto',
    vitrine: 'Edital aberto',
  }[o.motivo] || 'Edital aberto';
  const titulo = o.motivo === 'cidade'
    ? `Vai prestar ${esc(c.cidade)}? A preparação tática já está pronta.`
    : `Concurso da Guarda de ${esc(c.cidade)}/${c.uf}: prepare-se com a Academia.`;
  let pitch = 'Aulas diretas ao ponto, focadas no edital e no estilo da banca, para você chegar na prova sabendo o que vai cair.';
  if (local === 'resultado' && o.nota != null) {
    if (o.nota >= 70) pitch = 'Sua nota já é de quem disputa vaga. A preparação tática fecha as lacunas que ainda custam pontos e te leva pronto para o dia da prova.';
    else if (o.nota >= 45) pitch = 'Você já tem base. Com estudo direcionado ao edital e à banca, os pontos que faltam ficam ao seu alcance.';
    else pitch = 'Todo aprovado começou de algum lugar. A preparação tática organiza o conteúdo do edital para você evoluir rápido, sem perder tempo.';
  }
  return { kicker, titulo, pitch };
}

function precoOferta(c) {
  const p = [];
  if (c.parcelas && c.valor_parcela) p.push(`<b>${c.parcelas}x de ${brl(c.valor_parcela)}</b>`);
  if (c.preco_pix) p.push(`${p.length ? 'ou ' : ''}<b>${brl(c.preco_pix)}</b> no PIX`);
  return p.length ? `<div class="of-preco">${p.join(' ')}</div>` : '';
}

async function montarOferta(box, local, params = {}) {
  if (!box) return;
  let o;
  try {
    const q = new URLSearchParams({ local, ...params });
    o = await api('/api/oferta?' + q.toString(), { semRedirect: true });
  } catch (e) { o = null; }
  if (!o || !o.curso) { box.classList.add('oculto'); box.innerHTML = ''; return; }
  const c = o.curso, t = textoOferta(o, local);
  const generica = !c.imagem || /brasao-academia/.test(c.imagem);
  box.innerHTML = `
    <div class="of-img${generica ? ' of-img-gen' : ''}">
      ${generica ? `<img src="${BRASAO}" alt=""><span>${esc(c.cidade)}<small>${esc(c.uf)}</small></span>` : `<img src="${esc(c.imagem)}" alt="${esc(c.titulo)}" loading="lazy">`}
    </div>
    <div class="of-txt">
      <span class="kicker">${ms('local_police')}${esc(t.kicker)}</span>
      <h3>${t.titulo}</h3>
      <p class="of-nome">${esc(c.titulo)}</p>
      <p class="of-pitch">${t.pitch}</p>
      ${precoOferta(c)}
      <div class="of-acoes">
        <a class="btn btn-ouro" href="${esc(c.link)}" target="_blank" rel="noopener" data-of="curso">${ms('school')}Quero me preparar</a>
        ${o.motivo === 'vitrine' && o.total > 1 || o.outros ? `<a class="btn btn-linha btn-sm" href="${esc(o.vitrine)}" target="_blank" rel="noopener" data-of="vitrine">Ver todos os cursos</a>` : ''}
      </div>
    </div>`;
  box.classList.remove('oculto');
  box._oferta = { slug: c.slug, local, motivo: o.motivo, tentativa: params.tentativa || null };
  if (box._ligado) return; // o painel redesenha a oferta ao trocar de estado: um único ouvinte basta
  box._ligado = true;
  box.addEventListener('click', e => {
    const a = e.target.closest('a[data-of]');
    if (!a || !box._oferta) return;
    const d = box._oferta;
    const corpo = JSON.stringify({ ...d, motivo: a.dataset.of === 'vitrine' ? 'vitrine' : d.motivo });
    try { navigator.sendBeacon('/api/oferta/clique', new Blob([corpo], { type: 'text/plain' })); } catch (err) { /* sem rastreio, o link abre igual */ }
  });
}
