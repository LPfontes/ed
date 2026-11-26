// Senhas (scrypt), tokens de sessão e limite de tentativas de login.
import { createHash, createHmac, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const PARAMETROS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const TAMANHO = 64;

export async function gerarHashSenha(senha) {
  const sal = randomBytes(16);
  const hash = await scrypt(String(senha).normalize('NFKC'), sal, TAMANHO, PARAMETROS);
  return ['scrypt', PARAMETROS.N, PARAMETROS.r, PARAMETROS.p, sal.toString('base64'), hash.toString('base64')].join('$');
}

export async function conferirSenha(senha, armazenado) {
  const partes = String(armazenado ?? '').split('$');
  if (partes.length !== 6 || partes[0] !== 'scrypt') return false;
  const [, N, r, p, sal, esperado] = partes;
  const alvo = Buffer.from(esperado, 'base64');
  const hash = await scrypt(String(senha).normalize('NFKC'), Buffer.from(sal, 'base64'), alvo.length, {
    N: Number(N), r: Number(r), p: Number(p), maxmem: PARAMETROS.maxmem
  });
  return hash.length === alvo.length && timingSafeEqual(hash, alvo);
}

// Usado quando o usuário não existe, para a resposta levar o mesmo tempo de uma senha errada.
export const HASH_FALSO = await gerarHashSenha(randomBytes(12).toString('hex'));

export const novoId = () => randomUUID();
export const novoToken = () => randomBytes(32).toString('base64url');
export const hashToken = token => createHash('sha256').update(String(token)).digest('hex');

export function verificarTokenSso(token, segredo) {
  if (!token || !segredo || typeof token !== 'string') return null;
  const partes = token.split('.');
  if (partes.length !== 3) return null;
  const [header, corpo, assinatura] = partes;
  const esperada = createHmac('sha256', segredo).update(`${header}.${corpo}`).digest('base64url');
  const bufA = Buffer.from(assinatura);
  const bufB = Buffer.from(esperada);
  if (bufA.length !== bufB.length || !timingSafeEqual(bufA, bufB)) return null;
  try {
    const payload = JSON.parse(Buffer.from(corpo, 'base64url').toString('utf8'));
    if (payload.exp && Math.floor(Date.now() / 1000) > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export function criarLimitador({ maximo = 5, janelaMs = 15 * 60e3, bloqueioMs = 5 * 60e3 } = {}) {
  const registros = new Map();
  return {
    minutosBloqueado(chave) {
      const registro = registros.get(chave);
      return registro?.ate > Date.now() ? Math.ceil((registro.ate - Date.now()) / 60e3) : 0;
    },
    falhou(chave) {
      const agora = Date.now();
      const anterior = registros.get(chave);
      const registro = anterior && agora - anterior.inicio < janelaMs ? anterior : { inicio: agora, falhas: 0, ate: 0 };
      registro.falhas += 1;
      if (registro.falhas >= maximo) Object.assign(registro, { ate: agora + bloqueioMs, falhas: 0, inicio: agora });
      registros.set(chave, registro);
    },
    limpar(chave) {
      registros.delete(chave);
    },
    podar() {
      const agora = Date.now();
      for (const [chave, registro] of registros) if (registro.ate < agora && agora - registro.inicio > janelaMs) registros.delete(chave);
    }
  };
}
