// Configuração lida das variáveis de ambiente (veja o README).
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const RAIZ = resolve(fileURLToPath(new URL('..', import.meta.url)));

function normalizarBasePath(valor) {
  const limpo = String(valor ?? '').trim().replace(/\/+$/, '');
  if (!limpo) return '';
  return limpo.startsWith('/') ? limpo : `/${limpo}`;
}

export function lerConfig(env = process.env) {
  const pastaDados = resolve(RAIZ, env.ED_DADOS ?? 'data');
  return {
    porta: Number(env.ED_PORTA ?? env.PORT ?? 3000),
    host: env.ED_HOST ?? '0.0.0.0',
    pastaDados,
    arquivoBanco: resolve(pastaDados, 'ed.sqlite'),
    pastaPublica: resolve(RAIZ, 'public'),
    basePath: normalizarBasePath(env.ED_BASE_PATH),
    horasSessao: Number(env.ED_HORAS_SESSAO ?? 8),
    cookieSeguro: ['sempre', 'nunca'].includes(env.ED_COOKIE_SEGURO) ? env.ED_COOKIE_SEGURO : 'auto',
    confiarProxy: env.ED_CONFIAR_PROXY === '1',
    ssoSecret: env.SSO_SECRET || env.JWT_SECRET || 'dda44fc86d93b0f196a4ad1612a17e9cfd451e3f29f9e25ad3bec3fab02030df82765460ededd62e84ff65d54f179d94'
  };
}
