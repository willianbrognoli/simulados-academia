'use strict';
/* Admin: oferta de cursos da Academia nos simulados (cursos sincronizados do site) */
let CUR = null;
const brlA = v => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const MODOS = { auto: 'Automático (padrão)', sempre: 'Sempre oferecer', nunca: 'Desligado' };

window.abrirCursos = async () => {
  try { CUR = await adm('/api/admin/cursos'); } catch (e) { toast(e.message, 'erro'); return; }
  desenharCfg();
  desenharCursos();
};

function desenharCfg() {
  const c = CUR.config, oferecidos = CUR.cursos.filter(x => x.oferecido);
  const chk = (id, on, txt) => `<label class="check"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}> ${txt}</label>`;
  $('#cur-cfg').innerHTML = `
    ${chk('cfg-ativo', c.ativo, '<b>Oferta ligada</b>')}
    ${chk('cfg-resultado', c.resultado, 'No resultado do simulado')}
    ${chk('cfg-painel', c.painel, 'No painel do aluno')}
    <label>Sem curso no estado do aluno:
      <select id="cfg-sem"><option value="vitrine" ${c.sem_curso === 'vitrine' ? 'selected' : ''}>mostrar o curso mais recente e "ver todos"</option>
      <option value="nada" ${c.sem_curso === 'nada' ? 'selected' : ''}>não mostrar nada</option></select></label>
    <label>Curso fixo para todos (opcional):
      <select id="cfg-dest"><option value="">— nenhum (escolha automática) —</option>
      ${oferecidos.map(x => `<option value="${esc(x.slug)}" ${c.destaque === x.slug ? 'selected' : ''}>${esc(x.cidade)}/${esc(x.uf)}</option>`).join('')}</select></label>`;
  $('#cur-cfg').onchange = async () => {
    try {
      CUR.config = await adm('/api/admin/oferta', { method: 'PUT', body: {
        ativo: $('#cfg-ativo').checked, resultado: $('#cfg-resultado').checked, painel: $('#cfg-painel').checked,
        sem_curso: $('#cfg-sem').value, destaque: $('#cfg-dest').value || null } });
      toast('Configuração salva.', 'ok');
    } catch (e) { toast(e.message, 'erro'); }
  };
}

function desenharCursos() {
  const s = CUR.sincronizacao;
  $('#cur-sync').textContent = s ? `Última leitura: ${fmtData(s.em)} · ${s.vitrine} na vitrine · ${s.publicadas} páginas${s.erros ? ` · ${s.erros} com erro` : ''}` : 'O site ainda não foi lido.';
  $('#cur-lista').innerHTML = CUR.cursos.length ? `<div class="cur-tab"><table>
    <thead><tr><th>Curso</th><th>No site</th><th>Preço</th><th>30 dias</th><th>Oferta</th></tr></thead>
    <tbody>${CUR.cursos.map(c => `<tr class="${c.oferecido ? '' : 'off'}">
      <td><b>${esc(c.cidade)}/${esc(c.uf)}</b><br><a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.titulo)}</a></td>
      <td>${c.no_site ? '<span class="tag ok">na vitrine</span>'
        : !c.publicado ? '<span class="tag bad">saiu do site</span>'
        : c.esteve_na_vitrine ? '<span class="tag">saiu da vitrine</span>'
        : '<span class="tag ok">lançado (ainda fora da vitrine)</span>'}</td>
      <td>${c.parcelas ? `${c.parcelas}x ${brlA(c.valor_parcela)}<br>` : ''}${brlA(c.preco_pix)} PIX</td>
      <td>${c.exibicoes_30d} exibições<br>${c.cliques_30d} cliques${c.exibicoes_30d ? ` (${(100 * c.cliques_30d / c.exibicoes_30d).toFixed(1)}%)` : ''}</td>
      <td><select data-slug="${esc(c.slug)}">${Object.entries(MODOS).map(([k, v]) => `<option value="${k}" ${c.modo === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
        <br><small>${c.oferecido ? 'oferecido aos alunos' : 'não oferecido'}</small></td>
    </tr>`).join('')}</tbody></table></div>` : '<p class="vazio">Nenhum curso lido ainda. Clique em "Ler o site agora".</p>';
}

$('#cur-lista').addEventListener('change', async e => {
  const sel = e.target.closest('select[data-slug]');
  if (!sel) return;
  try { await adm('/api/admin/cursos/' + encodeURIComponent(sel.dataset.slug), { method: 'PUT', body: { modo: sel.value } }); toast('Salvo.', 'ok'); window.abrirCursos(); }
  catch (err) { toast(err.message, 'erro'); }
});

$('#cur-sinc').addEventListener('click', async () => {
  const b = $('#cur-sinc'); b.disabled = true;
  try { const r = await adm('/api/admin/cursos/sincronizar', { method: 'POST' }); toast(`Site lido: ${r.vitrine} na vitrine, ${r.novos} novo(s).`, 'ok'); await window.abrirCursos(); }
  catch (e) { toast(e.message, 'erro'); } finally { b.disabled = false; }
});

$('#prev-ver').addEventListener('click', async () => {
  const q = new URLSearchParams({ uf: $('#prev-uf').value.trim().toUpperCase(), municipio: $('#prev-cid').value.trim() });
  try {
    const r = await adm('/api/admin/oferta/previa?' + q);
    const mot = { cidade: 'mesma cidade', estado: 'mesmo estado', historico: 'histórico do aluno', vitrine: 'sem curso no estado: curso mais recente', destaque: 'curso fixo' };
    $('#prev-res').innerHTML = r.curso ? `Aparece <b>${esc(r.curso.titulo)}</b> (${esc(r.curso.uf)}), motivo: ${mot[r.motivo] || r.motivo}.` : 'Nenhum curso aparece para esse caso.';
  } catch (e) { toast(e.message, 'erro'); }
});
