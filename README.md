# ED · Encargos Docentes

Cadastro de encargos, docentes e atribuições (com portaria e período), ranking de pontuação dos docentes, perfis de administrador e visitante e relatório de acessos.

A aplicação é independente: um único processo Node.js serve as telas e a API e guarda tudo num banco SQLite próprio (um arquivo em `data/`). Não há dependências para instalar.

## Requisitos

- **Node.js 22.13 ou mais novo** (usa o SQLite embutido no Node, módulo `node:sqlite`), **ou**
- **Docker** (a imagem já vem com o Node certo).

## Rodando

```bash
npm start
```

Abra `http://localhost:3000/`.

### Banco pronto com o administrador

O projeto já vem com o banco criado em `data/ed.sqlite`, com todas as tabelas e a conta de administrador:

- usuário: `admin`
- senha: **provisória**, enviada separadamente (não fica no código)

No primeiro login com essa senha, o ED pede para o professor escolher o próprio usuário de login (vem preenchido com `admin`), o nome que aparece no topo e uma senha nova, e só libera o sistema depois disso. A senha provisória deixa de valer na hora.

Ao publicar, leve a pasta `data/` junto com o projeto. Ela está no `.gitignore` para o banco com os dados reais nunca ir parar no repositório; se for publicar pelo git, copie `data/ed.sqlite` para o servidor à parte.

Se a pasta `data/` não existir, o servidor cria um banco vazio e a tela pede para criar o administrador no primeiro acesso. Nesse caso, faça isso logo depois de publicar, porque até lá qualquer pessoa que abrir o endereço pode criá-lo. Também dá para criar pelo terminal: `npm run admin -- criar "Nome do Professor" usuario`.

Na primeira execução o Node avisa `.env not found. Continuing without it.`; é só um aviso de que não há arquivo `.env`.

## Configuração

Tudo é opcional e vem de variáveis de ambiente. Também dá para colocá-las num arquivo `.env` na pasta do projeto (veja `.env.exemplo`).

| Variável | Padrão | Para que serve |
|---|---|---|
| `ED_PORTA` | `3000` | Porta HTTP. `PORT` também é aceita. |
| `ED_HOST` | `0.0.0.0` | Endereço de escuta. Use `127.0.0.1` quando só o proxy deve acessar. |
| `ED_DADOS` | `data` | Pasta do banco (`ed.sqlite`) e dos backups. |
| `ED_BASE_PATH` | vazio | Subcaminho público, por exemplo `/ed`. Veja abaixo. |
| `ED_HORAS_SESSAO` | `8` | Horas sem uso até a sessão expirar. |
| `ED_COOKIE_SEGURO` | `auto` | `sempre` exige HTTPS para o cookie de sessão; `auto` usa quando a conexão é HTTPS. |
| `ED_CONFIAR_PROXY` | `0` | `1` quando há proxy na frente: passa a usar `X-Forwarded-For` e `X-Forwarded-Proto`. |

## Junto com outras aplicações no mesmo servidor

O ED não depende das outras aplicações: tem banco, porta e sessão próprios (o cookie se chama `ed_sessao`). O menu inicial só precisa apontar para o endereço do ED. Há duas formas de publicar.

**Porta própria.** Rode com `ED_PORTA=3001` (por exemplo) e aponte o menu para `http://servidor:3001/`.

**Subcaminho atrás de um proxy** (por exemplo `https://servidor/ed/`). Rode com `ED_BASE_PATH=/ed`, `ED_HOST=127.0.0.1` e `ED_CONFIAR_PROXY=1`, e repasse o caminho **sem cortar o prefixo**:

```nginx
location /ed/ {
    proxy_pass http://127.0.0.1:3001;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

No Caddy: `handle /ed* { reverse_proxy 127.0.0.1:3001 }`.

O endereço sem a barra final (`/ed`) é redirecionado para `/ed/`. A interface usa caminhos relativos, então funciona em qualquer subcaminho.

## Mantendo no ar

**systemd** (`/etc/systemd/system/ed.service`):

```ini
[Unit]
Description=ED - Encargos Docentes
After=network.target

[Service]
WorkingDirectory=/opt/ed
ExecStart=/usr/bin/npm start
Environment=ED_PORTA=3001
Restart=on-failure
User=www-data

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now ed
```

**Docker:**

```bash
docker build -t ed .
sudo chown -R 1000:1000 data      # o contêiner roda com o usuário node (uid 1000)
docker run -d --name ed --restart unless-stopped -p 3001:3000 -v "$(pwd)/data:/app/data" ed
```

Assim o contêiner usa o banco pronto da pasta `data/` e os dados ficam fora dele.

Com subcaminho: acrescente `-e ED_BASE_PATH=/ed -e ED_CONFIAR_PROXY=1`. Para os comandos de administração: `docker exec -it ed node --disable-warning=ExperimentalWarning scripts/admin.js listar`.

## Banco de dados

- Arquivo: `data/ed.sqlite` (mais `-wal` e `-shm`, que fazem parte dele enquanto o servidor roda).
- O esquema é criado e atualizado sozinho ao iniciar (migrações em `src/banco.js`).
- **Backup** (pode rodar com o servidor ligado): `npm run backup` grava em `data/backups/`. Agende no cron, por exemplo todo dia às 2h: `0 2 * * * cd /opt/ed && npm run backup`.
- **Restaurar:** pare o servidor, substitua `data/ed.sqlite` pelo backup, apague `ed.sqlite-wal` e `ed.sqlite-shm` e ligue de novo.

## Administração pelo terminal

```bash
npm run admin -- listar                              # administradores
npm run admin -- criar "Nome" usuario [senha]        # novo administrador
npm run admin -- redefinir-senha usuario [senha]     # esqueceu a senha
```

Sem senha informada, uma senha provisória aleatória é gerada e mostrada; no primeiro login com ela, o ED pede uma senha nova. Cada pessoa também pode trocar a própria senha clicando no nome, no canto superior direito (**Minha conta**).

## Importando os dados da versão antiga

A versão anterior guardava tudo no navegador. Para trazer os cadastros:

1. Abra a versão antiga no mesmo navegador em que os dados foram cadastrados.
2. Pressione F12, vá em **Console** e rode `copy(localStorage.getItem('eugenix.registros.v1'))`.
3. Cole num arquivo, por exemplo `dados.json`.
4. Com o banco ainda vazio: `npm run importar -- dados.json`.

Encargos, docentes e atribuições são importados. As contas de visitante precisam ser criadas de novo pela tela **Visitantes** (as senhas antigas não são compatíveis). Se algum registro tiver problema, nada é gravado e o script lista o que corrigir.

## API

Todas as rotas respondem JSON. As que alteram dados exigem o cabeçalho `X-Requested-With: ED`.

| Método e rota | Quem pode | O que faz |
|---|---|---|
| `GET /api/saude` | todos | Verificação de funcionamento (`{"ok":true}`). |
| `GET /api/sessao` | todos | Usuário logado e se o administrador já existe. |
| `POST /api/configurar` | todos, uma vez | Cria o primeiro administrador. |
| `POST /api/entrar` / `POST /api/sair` | todos / logados | Login e logout (registra entrada e saída dos visitantes). |
| `POST /api/atividade` | logados | Marca a última atividade do visitante. |
| `PUT /api/conta` | logados | Troca a própria senha (e o usuário e o nome, para o administrador). Exige a senha atual. |
| `GET /api/dados` | logados | Cadastros. Visitantes e acessos só para o administrador. |
| `POST`, `PUT /:id`, `DELETE /:id` em `/api/encargos`, `/api/docentes`, `/api/atribuicoes`, `/api/visitantes` | administrador | Cadastros. |

## Segurança

- Senhas com scrypt e sal; ninguém consegue ler uma senha, só redefinir.
- Senha provisória obriga a troca no primeiro login; até lá, a conta não acessa nada além da troca.
- Sessão em cookie `HttpOnly` e `SameSite=Lax`, guardada no banco só como hash; expira após `ED_HORAS_SESSAO` horas sem uso.
- Proteção contra requisições de outros sites (cabeçalho obrigatório) e bloqueio de 5 minutos após 5 senhas erradas.
- Permissões conferidas no servidor: visitante só lê o que o Painel precisa.
- Em produção, publique com HTTPS (pelo proxy) e use `ED_COOKIE_SEGURO=sempre`.

## Estrutura

```
server.js          ponto de entrada
src/app.js         rotas da API, sessões e arquivos estáticos
src/banco.js       esquema, migrações e consultas SQLite
src/validacao.js   regras dos cadastros
src/seguranca.js   senhas, tokens e limite de tentativas
src/config.js      variáveis de ambiente
scripts/           administração, backup e importação
public/            interface (HTML, CSS e JavaScript, sem build)
data/              banco de dados (criado ao rodar; fora do git)
```
