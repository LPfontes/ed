// Cópia de segurança do banco. Pode rodar com o servidor ligado.
//   npm run backup                 -> data/backups/ed-AAAA-MM-DD-HHMM.sqlite
//   npm run backup -- <arquivo>    -> no caminho informado
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { abrirBanco } from '../src/banco.js';
import { lerConfig } from '../src/config.js';

const config = lerConfig();
const agora = new Date();
const carimbo = `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}-${String(agora.getDate()).padStart(2, '0')}-${String(agora.getHours()).padStart(2, '0')}${String(agora.getMinutes()).padStart(2, '0')}`;
const destino = resolve(process.argv[2] ?? resolve(config.pastaDados, 'backups', `ed-${carimbo}.sqlite`));

if (existsSync(destino)) {
  console.log(`Já existe um arquivo em ${destino}. Escolha outro nome.`);
  process.exit(1);
}
mkdirSync(dirname(destino), { recursive: true });
const repo = abrirBanco(config.arquivoBanco);
repo.backup(destino);
repo.fechar();
console.log(`Backup salvo em ${destino}`);
