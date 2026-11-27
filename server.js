// ED · Encargos Docentes — ponto de entrada do servidor.
// Uso: npm start   (ou: node --disable-warning=ExperimentalWarning server.js)
import { abrirBanco } from './src/banco.js';
import { criarServidor } from './src/app.js';
import { lerConfig } from './src/config.js';
import { gerarHashSenha } from './src/seguranca.js';
import { normalizarUsuario } from './src/validacao.js';

const config = lerConfig();
const repo = abrirBanco(config.arquivoBanco);

// Garante a sincronização do administrador padrão unificado
await (async function garantirAdminPadrao() {
  const adminNome = (process.env.ADMIN_NAME || 'Administrador do Sistema').trim();
  const adminSenha = process.env.ADMIN_PASSWORD || 'admin123';
  const adminEmail = normalizarUsuario(process.env.ADMIN_EMAIL || 'admin@spd.local');
  const adminUser = normalizarUsuario(process.env.ADMIN_USER || 'admin');
  const senhaHash = await gerarHashSenha(adminSenha);

  for (const login of new Set([adminUser, adminEmail].filter(Boolean))) {
    const existente = repo.usuarioPorLogin(login);
    if (!existente) {
      repo.inserirUsuario({
        perfil: 'admin',
        nome: adminNome,
        usuario: login,
        senhaHash,
        situacao: 'ativo',
        trocarSenha: false
      });
    } else {
      repo.atualizarConta(existente.id, {
        nome: adminNome,
        usuario: login,
        senhaHash
      });
    }
  }
})();

const servidor = criarServidor({ repo, ...config });

servidor.listen(config.porta, config.host, () => {
  const endereco = `http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.porta}${config.basePath}/`;
  console.log(`ED · Encargos Docentes rodando em ${endereco}`);
  console.log(`Banco de dados: ${config.arquivoBanco}`);
  if (!repo.existeAdmin()) console.log('Nenhum administrador cadastrado: abra o endereço acima para criar o primeiro.');
});

function encerrar(sinal) {
  console.log(`Recebido ${sinal}, encerrando...`);
  servidor.close(() => {
    repo.fechar();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', () => encerrar('SIGTERM'));
process.on('SIGINT', () => encerrar('SIGINT'));
