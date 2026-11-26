// Regras de validação do servidor. As mensagens são as mesmas que a tela mostra.
import { falha } from './http.js';

export const normalizar = valor => String(valor ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
export const normalizarUsuario = valor => normalizar(valor).replace(/[^a-z0-9._-]/g, '').slice(0, 30);
export const dataValida = valor => typeof valor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(valor) && !Number.isNaN(Date.parse(valor)) && new Date(valor).toISOString().slice(0, 10) === valor;
export const usuarioValido = valor => /^[a-z0-9._-]{3,30}$/.test(valor);

const texto = (valor, maximo) => String(valor ?? '').trim().slice(0, maximo);
const MSG_USUARIO = 'Use de 3 a 30 caracteres: letras minúsculas, números, ponto, hífen ou sublinhado';

export function validarEncargo(corpo) {
  const nome = texto(corpo.nome, 120);
  if (nome.length < 3) throw falha('Informe um nome com pelo menos 3 caracteres', 'nome');
  const peso = Number(corpo.peso);
  if (!Number.isFinite(peso) || peso <= 0 || peso > 999 || Math.abs(Math.round(peso * 100) - peso * 100) > 1e-6) {
    throw falha('Informe um peso entre 0,01 e 999 (ex: 2 ou 1,5)', 'peso');
  }
  return { nome, peso: Math.round(peso * 100) / 100 };
}

export function validarDocente(corpo) {
  const nome = texto(corpo.nome, 120);
  const siape = texto(corpo.siape, 7);
  const colegiado = texto(corpo.colegiado, 120);
  if (nome.length < 3) throw falha('Informe um nome com pelo menos 3 caracteres', 'nome');
  if (!/^\d{7}$/.test(siape)) throw falha('Informe o SIAPE com 7 dígitos numéricos', 'siape');
  if (colegiado.length < 2) throw falha('Informe o colegiado', 'colegiado');
  return { nome, siape, colegiado };
}

export function validarAtribuicao(corpo) {
  const docenteId = texto(corpo.docenteId, 64);
  const encargoId = texto(corpo.encargoId, 64);
  const portaria = texto(corpo.portaria, 60);
  const { inicio, fim } = corpo;
  if (!docenteId) throw falha('Selecione o docente', 'docenteId');
  if (!encargoId) throw falha('Selecione o encargo', 'encargoId');
  if (!portaria) throw falha('Informe o número da portaria', 'portaria');
  if (!dataValida(inicio)) throw falha('Informe uma data de início válida no formato dd/mm/aaaa', 'inicio');
  if (!dataValida(fim)) throw falha('Informe uma data de fim válida no formato dd/mm/aaaa', 'fim');
  if (fim < inicio) throw falha('A data final deve ser igual ou posterior à inicial', 'fim');
  return { docenteId, encargoId, portaria, inicio, fim };
}

export function validarVisitante(corpo, { novo }) {
  const docenteId = texto(corpo.docenteId, 64) || null;
  const nome = texto(corpo.nome, 120);
  const usuario = normalizarUsuario(corpo.usuario);
  const senha = String(corpo.senha ?? '');
  const situacao = corpo.situacao === 'bloqueado' ? 'bloqueado' : 'ativo';
  if (nome.length < 3) throw falha('Informe um nome com pelo menos 3 caracteres', 'nome');
  if (!usuarioValido(usuario)) throw falha(MSG_USUARIO, 'usuario');
  if (novo && !senha) throw falha('Defina uma senha para o visitante', 'senha');
  if (senha && (senha.length < 6 || senha.length > 128)) throw falha('A senha deve ter de 6 a 128 caracteres', 'senha');
  return { docenteId, nome, usuario, senha, situacao };
}

export function validarAdministrador(corpo) {
  const nome = texto(corpo.nome, 120);
  const usuario = normalizarUsuario(corpo.usuario);
  const senha = String(corpo.senha ?? '');
  if (nome.length < 3) throw falha('Informe um nome com pelo menos 3 caracteres', 'nome');
  if (!usuarioValido(usuario)) throw falha(MSG_USUARIO, 'usuario');
  if (senha.length < 6 || senha.length > 128) throw falha('A senha deve ter de 6 a 128 caracteres', 'senha');
  return { nome, usuario, senha };
}

export function validarConta(corpo, { perfil, trocaObrigatoria }) {
  const senhaAtual = String(corpo.senhaAtual ?? '');
  const novaSenha = String(corpo.novaSenha ?? '');
  const nome = perfil === 'admin' && corpo.nome !== undefined ? texto(corpo.nome, 120) : null;
  const usuario = perfil === 'admin' && corpo.usuario !== undefined ? normalizarUsuario(corpo.usuario) : null;
  if (usuario !== null && !usuarioValido(usuario)) throw falha(MSG_USUARIO, 'usuario');
  if (nome !== null && nome.length < 3) throw falha('Informe um nome com pelo menos 3 caracteres', 'nome');
  if (!senhaAtual) throw falha('Informe a senha atual', 'senhaAtual');
  if (trocaObrigatoria && !novaSenha) throw falha('Defina uma senha nova', 'novaSenha');
  if (novaSenha && (novaSenha.length < 6 || novaSenha.length > 128)) throw falha('A senha deve ter de 6 a 128 caracteres', 'novaSenha');
  if (novaSenha && novaSenha === senhaAtual) throw falha('A senha nova deve ser diferente da atual', 'novaSenha');
  return { nome, usuario, novaSenha };
}
