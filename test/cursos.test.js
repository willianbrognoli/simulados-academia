'use strict';
const test = require('node:test');
const assert = require('node:assert');
const C = require('../lib/cursos');

test('lerSlug extrai cidade e UF do link do curso', () => {
  const s = C.lerSlug('https://academiadepolicia.com.br/preparacao-tatica-guarda-municipal-de-angra-dos-reis-rj/');
  assert.deepStrictEqual(s, { slug: 'preparacao-tatica-guarda-municipal-de-angra-dos-reis-rj', cidadeSlug: 'angra-dos-reis', uf: 'RJ' });
  assert.strictEqual(C.lerSlug('https://academiadepolicia.com.br/quem-somos/'), null);
  assert.strictEqual(C.lerSlug('preparacao-tatica-guarda-municipal-de-x-zz'), null); // UF inválida
});

test('lerPagina usa o rótulo da vitrine e lê o preço', () => {
  const html = '<meta property="og:title" content="Preparação Tática GCM Florianopolis | 70% OFF"><meta property="og:description" content="Ainda dá tempo: 12x de R$ 20,37 ou R$ 197 no PIX."><meta property="og:image" content="https://x/y.png">';
  const p = C.lerPagina(html, { cidadeSlug: 'florianopolis', uf: 'SC', rotulo: 'GCM Florianópolis' });
  assert.strictEqual(p.cidade, 'Florianópolis');
  assert.strictEqual(p.titulo, 'Preparação Tática GCM Florianópolis');
  assert.strictEqual(p.preco_pix, 197);
  assert.strictEqual(p.parcelas, 12);
  assert.strictEqual(p.valor_parcela, 20.37);
});

test('escolher: cidade, depois estado, depois histórico, depois vitrine', () => {
  const cursos = [
    { slug: 'a', cidade: 'Campinas', uf: 'SP' },
    { slug: 'b', cidade: 'Angra dos Reis', uf: 'RJ' },
    { slug: 'c', cidade: 'Petrópolis', uf: 'RJ' },
  ];
  const cfg = { ativo: true, sem_curso: 'vitrine', destaque: null };
  assert.strictEqual(C.escolher(cursos, cfg, { uf: 'RJ', municipio: 'Petropolis' }).curso.slug, 'c');
  assert.strictEqual(C.escolher(cursos, cfg, { uf: 'RJ', municipio: 'Niterói' }).motivo, 'estado');
  assert.strictEqual(C.escolher(cursos, cfg, { uf: 'MG' }, ['SP']).curso.slug, 'a');
  assert.strictEqual(C.escolher(cursos, cfg, { uf: 'MG' }, []).motivo, 'vitrine');
  assert.strictEqual(C.escolher(cursos, { ...cfg, sem_curso: 'nada' }, { uf: 'MG' }, []), null);
  assert.strictEqual(C.escolher(cursos, { ...cfg, ativo: false }, { uf: 'SP' }), null);
  assert.strictEqual(C.escolher(cursos, { ...cfg, destaque: 'b' }, { uf: 'SP' }).curso.slug, 'b');
});
