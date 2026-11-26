// Administração pela linha de comando (no servidor).
//   npm run admin -- listar
//   npm run admin -- criar "<nome>" <usuario> [senha]
//   npm run admin -- redefinir-senha <usuario> [nova-senha]
// Sem senha informada, uma senha provisória aleatória é gerada e mostrada na tela;
// no primeiro login com ela, o ED pede uma senha nova.
import { randomInt } from 'node:crypto';
import { abrirBanco } from '../src/banco.js';
import { lerConfig } from '../src/config.js';
import { gerarHashSenha } from '../src/seguranca.js';
import { normalizarUsuario, usuarioValido } from '../src/validacao.js';

const [comando, ...args] = process.argv.slice(2);
const repo = abrirBanco(lerConfig().arquivoBanco);

function gerarSenha() {
  const letras = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from({ length: 10 }, () => letras[randomInt(letras.length)]).join('');
}

function sair(mensagem, codigo = 1) {
  console.log(mensagem);
  repo.fechar();
  process.exit(codigo);
}

if (comando === 'listar') {
  const admins = repo.administradores();
  if (!admins.length) sair('Nenhum administrador cadastrado.', 0);
  for (const admin of admins) console.log(`${admin.usuario}\t${admin.nome}`);
  sair('', 0);
} else if (comando === 'criar') {
  const [nome, login, senhaInformada] = args;
  const usuario = normalizarUsuario(login);
  if (!nome || nome.trim().length < 3) sair('Informe o nome (pelo menos 3 caracteres) entre aspas.');
  if (!usuarioValido(usuario)) sair('Usuário inválido: use de 3 a 30 caracteres (letras minúsculas, números, ponto, hífen ou sublinhado).');
  if (repo.usuarioPorLogin(usuario)) sair('Este usuário já existe.');
  const senha = senhaInformada ?? gerarSenha();
  if (senha.length < 6) sair('A senha deve ter pelo menos 6 caracteres.');
  repo.inserirUsuario({ perfil: 'admin', nome: nome.trim(), usuario, senhaHash: await gerarHashSenha(senha), trocarSenha: !senhaInformada });
  sair(`Administrador criado. Usuário: ${usuario}${senhaInformada ? '' : `  Senha provisória: ${senha}`}`, 0);
} else if (comando === 'redefinir-senha') {
  const [login, senhaInformada] = args;
  const usuario = repo.usuarioPorLogin(normalizarUsuario(login));
  if (!usuario) sair('Usuário não encontrado.');
  const senha = senhaInformada ?? gerarSenha();
  if (senha.length < 6) sair('A senha deve ter pelo menos 6 caracteres.');
  repo.trocarSenha(usuario.id, await gerarHashSenha(senha), !senhaInformada);
  repo.excluirSessoesDoUsuario(usuario.id);
  sair(`Senha de ${usuario.usuario} redefinida.${senhaInformada ? '' : `  Senha provisória: ${senha}`}`, 0);
} else {
  sair([
    'Comandos:',
    '  npm run admin -- listar',
    '  npm run admin -- criar "<nome>" <usuario> [senha]',
    '  npm run admin -- redefinir-senha <usuario> [nova-senha]'
  ].join('\n'));
}
