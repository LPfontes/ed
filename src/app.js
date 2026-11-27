// Aplicação HTTP do ED: API JSON + arquivos da interface (pasta public).
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { ErroHttp, enviarJson, falha, lerCookies, lerCorpo, montarCookie } from './http.js';
import { HASH_FALSO, conferirSenha, criarLimitador, gerarHashSenha, hashToken, novoToken, verificarTokenSso } from './seguranca.js';
import { normalizarUsuario, validarAdministrador, validarAtribuicao, validarConta, validarDocente, validarEncargo, validarVisitante } from './validacao.js';

const TIPOS_ARQUIVO = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

const CABECALHOS_SEGURANCA = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'"
};

export function criarServidor({ repo, pastaPublica, basePath = '', horasSessao = 8, cookieSeguro = 'auto', confiarProxy = false, ssoSecret = 'dda44fc86d93b0f196a4ad1612a17e9cfd451e3f29f9e25ad3bec3fab02030df82765460ededd62e84ff65d54f179d94' }) {
  const PUBLICO = resolve(pastaPublica);
  const COOKIE = 'ed_sessao';
  const caminhoCookie = basePath ? `${basePath}/` : '/';
  const limitador = criarLimitador();
  const duracaoSessao = horasSessao * 3600e3;

  const limpeza = setInterval(() => {
    repo.limparSessoesExpiradas();
    limitador.podar();
  }, 30 * 60e3);
  limpeza.unref();

  const ipDe = req => (confiarProxy && String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim()) || req.socket.remoteAddress || '';
  const seguroPara = req => cookieSeguro === 'sempre' || (cookieSeguro === 'auto' && (req.socket.encrypted || (confiarProxy && req.headers['x-forwarded-proto'] === 'https')));
  const publico = usuario => ({ id: usuario.id, nome: usuario.nome, usuario: usuario.usuario, perfil: usuario.perfil, docenteId: usuario.docenteId ?? null, trocarSenha: Boolean(usuario.trocarSenha) });

  function abrirSessao(ctx, usuario, acessoId) {
    const token = novoToken();
    repo.criarSessao(hashToken(token), usuario.id, acessoId, new Date(Date.now() + duracaoSessao).toISOString());
    ctx.cookies.push(montarCookie(COOKIE, token, { caminho: caminhoCookie, seguro: seguroPara(ctx.req) }));
  }

  function encerrarCookie(ctx) {
    ctx.cookies.push(montarCookie(COOKIE, '', { caminho: caminhoCookie, seguro: seguroPara(ctx.req), maxAge: 0 }));
  }

  function autenticar(req) {
    const token = lerCookies(req)[COOKIE];
    if (!token) return null;
    const tokenHash = hashToken(token);
    const sessao = repo.sessao(tokenHash, new Date().toISOString());
    if (!sessao) return null;
    if (sessao.perfil === 'visitante' && sessao.situacao !== 'ativo') {
      repo.excluirSessao(tokenHash);
      return null;
    }
    const novaExpiracao = Date.now() + duracaoSessao;
    if (novaExpiracao - Date.parse(sessao.expiraEm) > 60e3) repo.renovarSessao(tokenHash, new Date(novaExpiracao).toISOString());
    return sessao;
  }

  // --- Sessão e acesso ---

  function sessaoAtual({ sessao }) {
    return { dados: { configurado: repo.existeAdmin(), usuario: sessao ? publico(sessao) : null } };
  }

  async function configurar(ctx) {
    if (repo.existeAdmin()) throw falha('O administrador já foi criado', null, 409);
    const dados = validarAdministrador(ctx.corpo);
    const senhaHash = await gerarHashSenha(dados.senha);
    const id = repo.transacao(() => {
      if (repo.existeAdmin()) throw falha('O administrador já foi criado', null, 409);
      return repo.inserirUsuario({ perfil: 'admin', nome: dados.nome, usuario: dados.usuario, senhaHash });
    });
    const usuario = { id, perfil: 'admin', nome: dados.nome, usuario: dados.usuario, docenteId: null };
    abrirSessao(ctx, usuario, null);
    return { status: 201, dados: { usuario: publico(usuario) } };
  }

  async function entrar(ctx) {
    const rawUsuario = String(ctx.corpo.usuario ?? '').trim();
    const login = normalizarUsuario(rawUsuario);
    const loginPrefixo = rawUsuario.includes('@') ? normalizarUsuario(rawUsuario.split('@')[0]) : login;
    const senha = String(ctx.corpo.senha ?? '');
    const chave = `${login}|${ipDe(ctx.req)}`;
    const minutos = limitador.minutosBloqueado(chave);
    if (minutos) throw falha(`Muitas tentativas. Tente de novo em ${minutos} min`, 'senha', 429);
    const usuario = (login && repo.usuarioPorLogin(login)) || (loginPrefixo && repo.usuarioPorLogin(loginPrefixo)) || null;
    const confere = await conferirSenha(senha, usuario?.senhaHash ?? HASH_FALSO);
    if (!usuario || !confere) {
      limitador.falhou(chave);
      throw falha('Usuário ou senha incorretos', 'senha');
    }
    if (usuario.perfil === 'visitante' && usuario.situacao !== 'ativo') throw falha('Acesso bloqueado. Fale com o administrador', 'usuario', 403);
    limitador.limpar(chave);
    const acessoId = usuario.perfil === 'visitante' ? repo.registrarEntrada(usuario) : null;
    abrirSessao(ctx, usuario, acessoId);
    return { dados: { usuario: publico(usuario) } };
  }

  function sair(ctx) {
    if (ctx.sessao.acessoId) repo.registrarSaida(ctx.sessao.acessoId);
    repo.excluirSessao(ctx.sessao.tokenHash);
    encerrarCookie(ctx);
    return { dados: { ok: true } };
  }

  async function autenticarViaSso(req, res, url) {
    const tokenSso = url.searchParams.get('token') || '';
    const payload = verificarTokenSso(tokenSso, ssoSecret);
    if (!payload) {
      res.writeHead(302, { Location: `${basePath}/` });
      return res.end();
    }

    const isAdmin = payload.role === 'ADMIN' || payload.perfil === 'admin';
    const rawLogin = payload.siape || payload.usuario || String(payload.email || '').split('@')[0] || 'admin';
    let loginNormalizado = normalizarUsuario(rawLogin);
    if (loginNormalizado.length < 3) loginNormalizado = isAdmin ? 'admin' : 'visitante';

    let usuario = repo.usuarioPorLogin(loginNormalizado);
    if (!usuario && isAdmin) {
      const admins = repo.administradores();
      if (admins.length > 0) {
        usuario = repo.usuarioPorId(admins[0].id);
      }
    }

    if (!usuario) {
      const senhaHash = await gerarHashSenha(novoToken());
      let docenteId = null;
      if (!isAdmin && payload.siape) {
        const doc = repo.docentePorSiape(String(payload.siape));
        if (doc && !repo.visitantePorDocente(doc.id)) docenteId = doc.id;
      }
      const novoIdUsuario = repo.transacao(() =>
        repo.inserirUsuario({
          perfil: isAdmin ? 'admin' : 'visitante',
          nome: String(payload.nome || loginNormalizado).slice(0, 120),
          usuario: loginNormalizado,
          senhaHash,
          docenteId,
          situacao: 'ativo',
          trocarSenha: false
        })
      );
      usuario = repo.usuarioPorId(novoIdUsuario);
    }

    const ctx = { req, res, cookies: [] };
    const acessoId = usuario.perfil === 'visitante' ? repo.registrarEntrada(usuario) : null;
    abrirSessao(ctx, usuario, acessoId);
    res.writeHead(302, {
      Location: `${basePath}/`,
      'Set-Cookie': ctx.cookies
    });
    res.end();
  }

  function atividade({ sessao }) {
    if (sessao.acessoId) repo.registrarAtividade(sessao.acessoId);
    return { dados: { ok: true } };
  }

  async function atualizarConta(ctx) {
    const { sessao } = ctx;
    const chave = `conta|${sessao.id}`;
    const minutos = limitador.minutosBloqueado(chave);
    if (minutos) throw falha(`Muitas tentativas. Tente de novo em ${minutos} min`, 'senhaAtual', 429);
    const valores = validarConta(ctx.corpo, { perfil: sessao.perfil, trocaObrigatoria: Boolean(sessao.trocarSenha) });
    const conta = repo.usuarioPorId(sessao.id);
    if (!(await conferirSenha(ctx.corpo.senhaAtual, conta.senhaHash))) {
      limitador.falhou(chave);
      throw falha('Senha atual incorreta', 'senhaAtual');
    }
    limitador.limpar(chave);
    if (valores.usuario) {
      const dono = repo.usuarioPorLogin(valores.usuario);
      if (dono && dono.id !== sessao.id) throw falha('Este usuário já está em uso', 'usuario');
    }
    const senhaHash = valores.novaSenha ? await gerarHashSenha(valores.novaSenha) : null;
    repo.atualizarConta(sessao.id, { nome: valores.nome ?? conta.nome, usuario: valores.usuario ?? conta.usuario, senhaHash });
    // Com senha nova, sessões abertas em outros computadores deixam de valer.
    if (senhaHash) repo.excluirOutrasSessoes(sessao.id, sessao.tokenHash);
    return { dados: { usuario: publico(repo.usuarioPorId(sessao.id)) } };
  }

  function dados({ sessao }) {
    const base = { encargos: repo.encargos(), docentes: repo.docentes(), atribuicoes: repo.atribuicoes() };
    if (sessao.perfil !== 'admin') return { dados: { ...base, visitantes: [], acessos: [] } };
    return { dados: { ...base, visitantes: repo.visitantes(), acessos: repo.acessos() } };
  }

  // --- Cadastros (somente administrador) ---

  const CADASTROS = {
    encargos: {
      buscar: repo.encargo,
      async validar(corpo, id) {
        const dados = validarEncargo(corpo);
        const existente = repo.encargoPorNome(dados.nome);
        if (existente && existente.id !== id) throw falha('Já existe um encargo com este nome', 'nome');
        return dados;
      },
      inserir: repo.inserirEncargo,
      atualizar: repo.atualizarEncargo,
      excluir: repo.excluirEncargo
    },
    docentes: {
      buscar: repo.docente,
      async validar(corpo, id) {
        const dados = validarDocente(corpo);
        const existente = repo.docentePorSiape(dados.siape);
        if (existente && existente.id !== id) throw falha('Já existe um docente cadastrado com este SIAPE', 'siape');
        return dados;
      },
      inserir: repo.inserirDocente,
      atualizar: repo.atualizarDocente,
      excluir: repo.excluirDocente
    },
    atribuicoes: {
      buscar: repo.atribuicao,
      async validar(corpo, id) {
        const dados = validarAtribuicao(corpo);
        if (!repo.docente(dados.docenteId)) throw falha('Selecione o docente', 'docenteId');
        if (!repo.encargo(dados.encargoId)) throw falha('Selecione o encargo', 'encargoId');
        const conflito = repo.conflitoAtribuicao(dados, id);
        if (conflito) {
          const data = iso => iso.split('-').reverse().join('/');
          throw falha(`Este docente já tem este encargo de ${data(conflito.inicio)} a ${data(conflito.fim)}. Ajuste as datas para não sobrepor`, 'inicio');
        }
        return dados;
      },
      inserir: repo.inserirAtribuicao,
      atualizar: repo.atualizarAtribuicao,
      excluir: repo.excluirAtribuicao
    },
    visitantes: {
      buscar: repo.visitante,
      async validar(corpo, id) {
        const dados = validarVisitante(corpo, { novo: !id });
        if (dados.docenteId) {
          if (!repo.docente(dados.docenteId)) throw falha('Selecione um docente válido', 'docenteId');
          const outro = repo.visitantePorDocente(dados.docenteId);
          if (outro && outro.id !== id) throw falha('Este docente já tem um acesso cadastrado', 'docenteId');
        }
        const dono = repo.usuarioPorLogin(dados.usuario);
        if (dono && dono.id !== id) throw falha('Este usuário já está em uso', 'usuario');
        const { senha, ...resto } = dados;
        return { ...resto, senhaHash: senha ? await gerarHashSenha(senha) : null };
      },
      inserir: dados => repo.inserirUsuario({ ...dados, perfil: 'visitante' }),
      atualizar(id, dados) {
        const alteradas = repo.atualizarVisitante(id, dados);
        // Senha nova ou bloqueio encerram as sessões abertas desse visitante.
        if (dados.senhaHash || dados.situacao === 'bloqueado') repo.excluirSessoesDoUsuario(id);
        return alteradas;
      },
      excluir: repo.excluirVisitante
    }
  };

  async function criar(tipo, ctx) {
    const cadastro = CADASTROS[tipo];
    const valores = await cadastro.validar(ctx.corpo, null);
    const id = repo.transacao(() => cadastro.inserir(valores));
    return { status: 201, dados: { id } };
  }

  async function atualizar(tipo, ctx) {
    const cadastro = CADASTROS[tipo];
    const { id } = ctx.params;
    if (!cadastro.buscar(id)) throw falha('Registro não encontrado', null, 404);
    const valores = await cadastro.validar(ctx.corpo, id);
    repo.transacao(() => cadastro.atualizar(id, valores));
    return { dados: { id } };
  }

  function excluir(tipo, ctx) {
    if (!CADASTROS[tipo].excluir(ctx.params.id)) throw falha('Registro não encontrado', null, 404);
    return { dados: { ok: true } };
  }

  // --- Rotas ---

  const rotas = [
    ['GET', '/api/saude', () => ({ dados: { ok: true } }), null],
    ['GET', '/api/sessao', sessaoAtual, null],
    ['POST', '/api/configurar', configurar, null],
    ['POST', '/api/entrar', entrar, null],
    ['POST', '/api/sair', sair, 'qualquer'],
    ['POST', '/api/atividade', atividade, 'qualquer'],
    ['PUT', '/api/conta', atualizarConta, 'qualquer'],
    ['GET', '/api/dados', dados, 'qualquer'],
    ...Object.keys(CADASTROS).flatMap(tipo => [
      ['POST', `/api/${tipo}`, ctx => criar(tipo, ctx), 'admin'],
      ['PUT', `/api/${tipo}/:id`, ctx => atualizar(tipo, ctx), 'admin'],
      ['DELETE', `/api/${tipo}/:id`, ctx => excluir(tipo, ctx), 'admin']
    ])
  ].map(([metodo, padrao, tratar, acesso]) => ({
    metodo,
    tratar,
    acesso,
    regex: new RegExp(`^${padrao.replace(':id', '([A-Za-z0-9_-]{1,64})')}$`)
  }));

  const LIVRES_NA_TROCA = new Set(['/api/conta', '/api/sair', '/api/atividade']);

  function encontrarRota(metodo, caminho) {
    let existeCaminho = false;
    for (const rota of rotas) {
      const achou = rota.regex.exec(caminho);
      if (!achou) continue;
      existeCaminho = true;
      if (rota.metodo === metodo) return { rota, params: { id: achou[1] } };
    }
    throw existeCaminho ? falha('Método não permitido', null, 405) : falha('Endereço não encontrado', null, 404);
  }

  async function tratarApi(req, res, caminho) {
    const ctx = { req, res, cookies: [] };
    const cabecalhos = () => (ctx.cookies.length ? { 'Set-Cookie': ctx.cookies } : {});
    try {
      const { rota, params } = encontrarRota(req.method, caminho);
      // Requisições que alteram dados precisam deste cabeçalho: outro site não consegue enviá-lo.
      if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'ED') throw falha('Requisição recusada', null, 403);
      ctx.params = params;
      ctx.sessao = autenticar(req);
      if (rota.acesso && !ctx.sessao) {
        encerrarCookie(ctx);
        throw falha('Sua sessão expirou. Entre novamente', null, 401);
      }
      // Conta com senha provisória só pode trocar a senha (ou sair) até definir uma nova.
      if (ctx.sessao?.trocarSenha && rota.acesso && !LIVRES_NA_TROCA.has(caminho)) throw falha('Defina uma senha nova para continuar', null, 403);
      if (rota.acesso === 'admin' && ctx.sessao.perfil !== 'admin') throw falha('Acesso restrito ao administrador', null, 403);
      ctx.corpo = req.method === 'POST' || req.method === 'PUT' ? await lerCorpo(req) : {};
      const resultado = await rota.tratar(ctx);
      enviarJson(res, resultado.status ?? 200, resultado.dados, cabecalhos());
    } catch (erro) {
      if (erro instanceof ErroHttp) return enviarJson(res, erro.status, { erro: erro.message, campo: erro.campo }, cabecalhos());
      if (/UNIQUE constraint failed/.test(String(erro?.message))) return enviarJson(res, 409, { erro: 'Já existe um registro com estes dados', campo: null }, cabecalhos());
      console.error(new Date().toISOString(), req.method, caminho, erro);
      enviarJson(res, 500, { erro: 'Erro interno do servidor', campo: null }, cabecalhos());
    }
  }

  async function servirArquivo(req, res, caminho) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      return res.end();
    }
    let relativo;
    try {
      relativo = caminho === '/' ? 'index.html' : decodeURIComponent(caminho).replace(/^\/+/, '');
    } catch {
      relativo = '';
    }
    const arquivo = resolve(PUBLICO, relativo);
    const tipo = TIPOS_ARQUIVO[extname(arquivo).toLowerCase()];
    try {
      if (!relativo || relativo.includes('\0') || !arquivo.startsWith(PUBLICO + sep) || !tipo) throw new Error('fora');
      const info = await stat(arquivo);
      if (!info.isFile()) throw new Error('fora');
      const conteudo = await readFile(arquivo);
      res.writeHead(200, {
        'Content-Type': tipo,
        'Content-Length': conteudo.length,
        'Cache-Control': extname(arquivo) === '.woff2' ? 'public, max-age=2592000' : 'no-cache',
        'Last-Modified': info.mtime.toUTCString()
      });
      res.end(req.method === 'HEAD' ? undefined : conteudo);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Página não encontrada');
    }
  }

  return createServer((req, res) => {
    for (const [nome, valor] of Object.entries(CABECALHOS_SEGURANCA)) res.setHeader(nome, valor);
    let url;
    try {
      url = new URL(req.url ?? '/', 'http://ed.local');
    } catch {
      res.writeHead(400);
      return res.end();
    }
    let caminho = url.pathname;
    if (basePath) {
      if (caminho === basePath) {
        res.writeHead(301, { Location: `${basePath}/${url.search}` });
        return res.end();
      }
      if (!caminho.startsWith(`${basePath}/`)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Página não encontrada');
      }
      caminho = caminho.slice(basePath.length);
    }
    if (caminho === '/api/sso' && req.method === 'GET') return void autenticarViaSso(req, res, url);
    if (caminho.startsWith('/api/')) return void tratarApi(req, res, caminho);
    return void servirArquivo(req, res, caminho);
  });
}
