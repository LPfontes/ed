// Utilidades HTTP: erros com status, leitura do corpo JSON, respostas e cookies.

export class ErroHttp extends Error {
  constructor(status, mensagem, campo = null) {
    super(mensagem);
    this.status = status;
    this.campo = campo;
  }
}

export const falha = (mensagem, campo = null, status = 400) => new ErroHttp(status, mensagem, campo);

export function lerCorpo(req, limite = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const partes = [];
    let tamanho = 0;
    let excedeu = false;
    req.on('data', parte => {
      if (excedeu) return;
      tamanho += parte.length;
      if (tamanho > limite) {
        excedeu = true;
        reject(new ErroHttp(413, 'Requisição grande demais'));
        return;
      }
      partes.push(parte);
    });
    req.on('end', () => {
      if (excedeu) return;
      if (!partes.length) return resolve({});
      try {
        const valor = JSON.parse(Buffer.concat(partes).toString('utf8'));
        resolve(valor && typeof valor === 'object' && !Array.isArray(valor) ? valor : {});
      } catch {
        reject(new ErroHttp(400, 'Dados inválidos'));
      }
    });
    req.on('error', reject);
  });
}

export function enviarJson(res, status, dados, cabecalhos = {}) {
  const corpo = JSON.stringify(dados ?? {});
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(corpo),
    ...cabecalhos
  });
  res.end(corpo);
}

export function lerCookies(req) {
  const cookies = {};
  for (const parte of String(req.headers.cookie ?? '').split(';')) {
    const indice = parte.indexOf('=');
    if (indice < 1) continue;
    const nome = parte.slice(0, indice).trim();
    try {
      cookies[nome] = decodeURIComponent(parte.slice(indice + 1).trim());
    } catch {
      cookies[nome] = '';
    }
  }
  return cookies;
}

export function montarCookie(nome, valor, { caminho = '/', seguro = false, maxAge = null } = {}) {
  const partes = [`${nome}=${encodeURIComponent(valor)}`, `Path=${caminho}`, 'HttpOnly', 'SameSite=Lax'];
  if (seguro) partes.push('Secure');
  if (maxAge !== null) partes.push(`Max-Age=${maxAge}`);
  return partes.join('; ');
}
