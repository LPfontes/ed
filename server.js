// ED · Encargos Docentes — ponto de entrada do servidor.
// Uso: npm start   (ou: node --disable-warning=ExperimentalWarning server.js)
import { abrirBanco } from './src/banco.js';
import { criarServidor } from './src/app.js';
import { lerConfig } from './src/config.js';

const config = lerConfig();
const repo = abrirBanco(config.arquivoBanco);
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
