'use strict';
// Relatórios em PDF sem bibliotecas: fontes padrão do PDF (Helvetica) com codificação WinAnsi.
// Larguras dos caracteres 32 a 255 (em milésimos do tamanho da fonte).
const LARGURAS = {
  F1: [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,761,556,556,222,556,333,1000,556,556,333,1000,667,333,1000,556,611,556,556,222,222,333,333,350,556,1000,333,1000,500,333,944,556,500,667,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500],
  F2: [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,761,556,611,278,556,500,1000,556,556,333,1000,667,333,1000,611,611,611,611,278,278,500,500,350,556,1000,333,1000,556,333,944,611,500,667,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556]
};

// Bytes da codificação WinAnsi (cp1252) para os caracteres fora do Latin-1.
const WIN_ANSI = { 0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f };
const TROCAS = { '≈': '~', '→': '->', '←': '<-', ' ': ' ', ' ': ' ' };
const CORES = {
  tinta: [0.078, 0.129, 0.239],
  grafite: [0.31, 0.345, 0.4],
  apagado: [0.4, 0.44, 0.5],
  linha: [0.863, 0.886, 0.875],
  linhaSuave: [0.91, 0.925, 0.918],
  fundo: [0.945, 0.957, 0.953],
  ambar: [0.788, 0.541, 0.071],
  ambarSuave: [0.984, 0.953, 0.875]
};

function codigosPdf(texto) {
  const codigos = [];
  for (const char of String(texto ?? '').normalize('NFC')) {
    const trocado = TROCAS[char];
    if (trocado) { codigos.push(...[...trocado].map(c => c.charCodeAt(0))); continue; }
    const cp = char.codePointAt(0);
    if (cp === 9 || cp === 10 || cp === 13) codigos.push(32);
    else if ((cp >= 32 && cp < 127) || (cp >= 160 && cp <= 255)) codigos.push(cp);
    else codigos.push(WIN_ANSI[cp] ?? 63);
  }
  return codigos;
}

const larguraPdf = (codigos, fonte, tamanho) => codigos.reduce((soma, c) => soma + (LARGURAS[fonte][c - 32] ?? 556), 0) * tamanho / 1000;

// Quebra o texto em linhas que cabem na largura (palavras longas são cortadas).
function quebrarPdf(texto, fonte, tamanho, maximo) {
  const palavras = codigosPdf(texto).reduce((lista, c) => {
    if (c === 32) lista.push([]);
    else lista[lista.length - 1].push(c);
    return lista;
  }, [[]]).filter(p => p.length);
  const linhas = [];
  let atual = [];
  for (let palavra of palavras) {
    const tentativa = atual.length ? [...atual, 32, ...palavra] : palavra;
    if (larguraPdf(tentativa, fonte, tamanho) <= maximo) { atual = tentativa; continue; }
    if (atual.length) linhas.push(atual);
    while (larguraPdf(palavra, fonte, tamanho) > maximo && palavra.length > 1) {
      let corte = palavra.length - 1;
      while (corte > 1 && larguraPdf(palavra.slice(0, corte), fonte, tamanho) > maximo) corte--;
      linhas.push(palavra.slice(0, corte));
      palavra = palavra.slice(corte);
    }
    atual = palavra;
  }
  if (atual.length || !linhas.length) linhas.push(atual);
  return linhas;
}

const textoPdf = codigos => `(${codigos.map(c => (c === 40 || c === 41 || c === 92 ? '\\' : '') + String.fromCharCode(c)).join('')})`;
const corPdf = (cor, operador) => `${cor.map(n => n.toFixed(3)).join(' ')} ${operador}`;
const num = n => Number(n.toFixed(2));

/*
 * Gera um PDF de relatório em tabela.
 * modelo = { titulo, info: [linhas], resumo: [[rótulo, valor]], colunas: [{ titulo, peso, num }],
 *            linhas: [{ valores: [...], detalhe: [textos], destaque }], paisagem, vazio, geradoEm }
 */
function gerarPdf(modelo) {
  const [larguraPagina, alturaPagina] = modelo.paisagem ? [841.89, 595.28] : [595.28, 841.89];
  const margem = 40;
  const util = larguraPagina - margem * 2;
  const base = 52;
  const paginas = [];
  let ops;
  let y;

  const escrever = (x, yy, texto, { fonte = 'F1', tamanho = 9, cor = CORES.tinta, direita = false } = {}) => {
    const codigos = Array.isArray(texto) ? texto : codigosPdf(texto);
    const xx = direita ? x - larguraPdf(codigos, fonte, tamanho) : x;
    ops.push(`BT /${fonte} ${tamanho} Tf ${corPdf(cor, 'rg')} ${num(xx)} ${num(yy)} Td ${textoPdf(codigos)} Tj ET`);
  };
  const retangulo = (x, yy, l, a, cor) => ops.push(`${corPdf(cor, 'rg')} ${num(x)} ${num(yy)} ${num(l)} ${num(a)} re f`);
  const traco = (x1, y1, x2, y2, cor = CORES.linha, espessura = 0.6) => ops.push(`${corPdf(cor, 'RG')} ${espessura} w ${num(x1)} ${num(y1)} m ${num(x2)} ${num(y2)} l S`);

  const pesos = modelo.colunas.map(c => c.peso ?? 1);
  const totalPesos = pesos.reduce((a, b) => a + b, 0);
  const larguras = pesos.map(p => (p / totalPesos) * util);
  const inicios = larguras.map((_, i) => margem + larguras.slice(0, i).reduce((a, b) => a + b, 0));
  const pad = 5;
  const tamanho = 8.8;
  const entrelinha = 11.2;

  function cabecalhoTabela() {
    const altura = 20;
    retangulo(margem, y - altura, util, altura, CORES.fundo);
    modelo.colunas.forEach((col, i) => {
      const x = col.num ? inicios[i] + larguras[i] - pad : inicios[i] + pad;
      escrever(x, y - 13.2, col.titulo, { fonte: 'F2', tamanho: 8.2, cor: CORES.grafite, direita: col.num });
    });
    traco(margem, y - altura, margem + util, y - altura, CORES.linha);
    y -= altura;
  }

  function novaPagina(primeira = false) {
    ops = [];
    paginas.push(ops);
    y = alturaPagina - margem;
    retangulo(0, alturaPagina - 5, larguraPagina, 5, CORES.tinta);
    if (primeira) {
      escrever(margem, y - 8, 'ED · Encargos Docentes', { fonte: 'F2', tamanho: 9.5, cor: CORES.grafite });
      y -= 34;
      for (const linha of quebrarPdf(modelo.titulo, 'F2', 18, util)) {
        escrever(margem, y, linha, { fonte: 'F2', tamanho: 18 });
        y -= 22;
      }
      y += 4;
      for (const info of modelo.info ?? []) {
        for (const linha of quebrarPdf(info, 'F1', 9.5, util)) {
          escrever(margem, y - 4, linha, { tamanho: 9.5, cor: CORES.grafite });
          y -= 13.5;
        }
      }
      if (modelo.resumo?.length) {
        y -= 10;
        const porLinha = modelo.paisagem ? 4 : 3;
        const largura = util / porLinha;
        modelo.resumo.forEach(([rotulo, valor], i) => {
          const col = i % porLinha;
          if (col === 0 && i) y -= 40;
          const x = margem + col * largura;
          escrever(x, y - 8, rotulo, { tamanho: 8, cor: CORES.apagado });
          escrever(x, y - 26, quebrarPdf(valor, 'F2', 13, largura - 12)[0], { fonte: 'F2', tamanho: 13 });
        });
        y -= 44;
      }
      y -= 12;
    } else {
      escrever(margem, y - 8, `ED · Encargos Docentes — ${modelo.titulo}`, { fonte: 'F2', tamanho: 8.5, cor: CORES.grafite });
      y -= 24;
    }
    cabecalhoTabela();
  }

  novaPagina(true);
  if (!modelo.linhas.length) {
    escrever(margem + util / 2 - larguraPdf(codigosPdf(modelo.vazio || 'Nenhum registro'), 'F1', 10) / 2, y - 30, modelo.vazio || 'Nenhum registro', { tamanho: 10, cor: CORES.apagado });
  }
  for (const linha of modelo.linhas) {
    const fonte = linha.destaque ? 'F2' : 'F1';
    const celulas = linha.valores.map((valor, i) => quebrarPdf(valor, fonte, tamanho, larguras[i] - pad * 2));
    const xDetalhe = inicios[Math.min(1, inicios.length - 1)] + pad;
    const detalhe = (linha.detalhe ?? []).flatMap(texto => quebrarPdf(texto, 'F1', 7.8, margem + util - xDetalhe - pad));
    const altura = Math.max(...celulas.map(c => c.length)) * entrelinha + pad * 2 + (detalhe.length ? detalhe.length * 10 + 3 : 0);
    if (y - altura < base) novaPagina();
    if (linha.destaque) retangulo(margem, y - altura, util, altura, CORES.ambarSuave);
    celulas.forEach((linhas, i) => {
      const col = modelo.colunas[i];
      linhas.forEach((codigos, n) => {
        const x = col.num ? inicios[i] + larguras[i] - pad : inicios[i] + pad;
        escrever(x, y - pad - 8.4 - n * entrelinha, codigos, { fonte, tamanho, direita: col.num });
      });
    });
    let yDetalhe = y - pad - Math.max(...celulas.map(c => c.length)) * entrelinha - 6;
    for (const codigos of detalhe) {
      escrever(xDetalhe, yDetalhe, codigos, { tamanho: 7.8, cor: CORES.apagado });
      yDetalhe -= 10;
    }
    y -= altura;
    traco(margem, y, margem + util, y, CORES.linhaSuave, 0.5);
  }

  const gerado = modelo.geradoEm || '';
  paginas.forEach((pagina, i) => {
    ops = pagina;
    traco(margem, 36, margem + util, 36, CORES.linha, 0.5);
    escrever(margem, 24, gerado, { tamanho: 7.8, cor: CORES.apagado });
    escrever(margem + util, 24, `Página ${i + 1} de ${paginas.length}`, { tamanho: 7.8, cor: CORES.apagado, direita: true });
  });

  // Montagem do arquivo: catálogo, páginas, fontes padrão e um fluxo de conteúdo por página.
  const objetos = [];
  const reservar = () => objetos.push(null);
  const catalogo = reservar();
  const arvore = reservar();
  const f1 = reservar();
  const f2 = reservar();
  const info = reservar();
  objetos[f1 - 1] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objetos[f2 - 1] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  objetos[info - 1] = `<< /Title ${textoPdf(codigosPdf(modelo.titulo))} /Producer (ED - Encargos Docentes) >>`;
  const filhos = paginas.map(pagina => {
    const conteudo = pagina.join('\n');
    const fluxo = reservar();
    objetos[fluxo - 1] = `<< /Length ${conteudo.length} >>\nstream\n${conteudo}\nendstream`;
    const obj = reservar();
    objetos[obj - 1] = `<< /Type /Page /Parent ${arvore} 0 R /MediaBox [0 0 ${larguraPagina} ${alturaPagina}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${fluxo} 0 R >>`;
    return obj;
  });
  objetos[arvore - 1] = `<< /Type /Pages /Kids [${filhos.map(n => `${n} 0 R`).join(' ')}] /Count ${filhos.length} >>`;
  objetos[catalogo - 1] = `<< /Type /Catalog /Pages ${arvore} 0 R >>`;

  let saida = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const posicoes = objetos.map((corpo, i) => {
    const posicao = saida.length;
    saida += `${i + 1} 0 obj\n${corpo}\nendobj\n`;
    return posicao;
  });
  const xref = saida.length;
  saida += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${posicoes.map(p => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}`;
  saida += `trailer\n<< /Size ${objetos.length + 1} /Root ${catalogo} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(saida.length);
  for (let i = 0; i < saida.length; i++) bytes[i] = saida.charCodeAt(i);
  return new Blob([bytes], { type: 'application/pdf' });
}
