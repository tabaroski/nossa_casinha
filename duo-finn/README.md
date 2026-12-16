# Duo Finn · Finanças em casal

Painel financeiro para duas pessoas: saldo previsto, divisão da casa, cartões, contas a pagar, moradia e obra.
Cada um entra com o próprio login, do próprio celular, de qualquer rede — e o que um muda aparece na tela do outro na hora.

![Painel](docs/painel-claro.jpg)

| Tema escuro | Celular |
|---|---|
| ![Tema escuro](docs/painel-escuro.jpg) | <img src="docs/celular.jpg" width="260"> |

## O que dá pra fazer

- **Visão geral** — o painel do layout: tudo é calculado a partir dos dados (nada fixo).
- **Saldo previsto** — salário − sua parte da casa − contas pessoais − dia a dia. O lápis edita o salário ali mesmo.
- **Contas a pagar** — agrupadas pelo dia de vencimento; marque como paga com um toque.
- **Divisão da casa** — quem paga cada conta (toque para trocar), meio a meio, pela renda ou personalizado, e o “acerto” do mês (“Esposa te devolve R$ 533,68 no Pix”).
- **Cartões** — faturas mês a mês, compras parceladas que se espalham pelas faturas, limite livre, fatura paga/aberta/fechada.
- **Assinaturas no cartão** — streaming, apps, academia: cadastre uma vez e ela entra em todas as faturas, sem prazo. Reajuste vale “daqui pra frente” (as faturas antigas não mudam) e dá para encerrar quando cancelar.
- **Gastos por categoria** — o quadro da planilha na página inicial: **planejado × real × diferença** por categoria (mercado, alimentação, transporte, lazer…), com barra de quanto já foi usado e o que passou do planejado em vermelho. Toque numa categoria para ver o que entrou nela. Dá para ver só os seus gastos (contas da casa pela sua parte) ou os do casal, e cada um define o próprio planejado.
- **Moradia** — quanto da renda vai para morar, com a referência de 30%.
- **Obra/financiamento** — valor estimado até lançar o real, histórico e andamento.
- **Fluxo de caixa, Nossa casa, Nossa reserva, Nossa renda, Contas da casa** — as telas da barra lateral.
- Contas **fixas**, **parceladas** ou **só deste mês**; mudar valor “só neste mês” ou “daqui pra frente”; pular um mês.
- **Notificações**: contas vencendo/atrasadas, fatura fechando, acerto pendente e o que a outra pessoa alterou.
- Funciona **offline**: as mudanças ficam guardadas no aparelho e sincronizam quando a internet volta.
- Tema claro/escuro, layout de celular, instalável como app (PWA), backup e restauração.
- **Agentes de IA (MCP)** — conecte o Muse (WhatsApp), o Claude ou outro agente compatível e lance gastos, compras no cartão e assinaturas conversando; o que o agente faz aparece na hora para os dois, com o nome dele no histórico. Veja [Agentes de IA](#agentes-de-ia-muse-claude--mcp).

## Como a edição a dois funciona

Os dados ficam no servidor (SQLite no Raspberry Pi ou Postgres na Vercel). Cada alteração vira uma mutação pequena
(“marcar a Luz de dezembro como paga”), aplicada na hora na sua tela e enviada em segundo plano.

- Duas pessoas mexendo **em coisas diferentes** do mesmo item (ela troca o valor, você marca como pago) → as duas mudanças ficam.
- As duas mexendo **no mesmo campo** → vale a última que chegou ao servidor, e os dois aparelhos convergem para o mesmo valor.
- Se uma apagar algo que a outra estava editando, a edição é recusada com um aviso.
- No **Raspberry Pi** a atualização é instantânea (Server-Sent Events). Na **Vercel** os aparelhos consultam a cada ~3 s enquanto alguém está usando (e param quando a aba fica escondida, para o banco poder dormir).

Tudo isso é testado automaticamente: `npm run check` (38 verificações de API, incluindo gastos por categoria, o login dos agentes e o MCP) e `npm run stress` (300 edições simultâneas sem perder nada).

---

## Teste rápido no seu computador

Precisa do **Node.js 22.13 ou mais novo** (`node -v`).

```bash
npm install
npm start
```

Abra `http://localhost:3000`, crie o acesso e escolha **“Começar com dados de exemplo”** para ver o painel igual ao layout.
Só quer olhar sem servidor? Abra `http://localhost:3000/?demo` (modo demonstração, dados só no navegador).

---

## Raspberry Pi

Funciona em Pi 3B+, 4 ou 5 (Raspberry Pi OS **64 bits** recomendado). Usa o SQLite que já vem no Node — nada para compilar.

1. **Instale o Node 22** (se ainda não tiver):
   ```bash
   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
   sudo apt-get install -y nodejs
   ```
2. **Copie a pasta do projeto** para o Pi (por `git clone` ou `scp -r duo-finn pi@raspberrypi.local:~`).
3. **Instale como serviço** (sobe sozinho quando o Pi liga):
   ```bash
   cd ~/duo-finn
   bash deploy/install-pi.sh
   ```
   O script instala as dependências, roda o autoteste, cria o serviço `duofinn` e mostra o endereço na rede de casa (ex.: `http://192.168.0.20:3000`).
4. **Abra o endereço**, crie o acesso e depois use **Convidar** (menu do seu nome, embaixo à esquerda) para mandar o link para a outra pessoa.

Comandos úteis: `journalctl -u duofinn -f` (logs) · `sudo systemctl restart duofinn` · `npm run backup`.

**Com Docker** (alternativa ao passo 3): `docker compose up -d --build` — os dados ficam em `./data`.

### Acesso de qualquer lugar (redes diferentes)

O Pi fica em casa; para os dois usarem do 4G ou do trabalho, escolha **uma** opção:

**A) Tailscale — privado e o mais simples** (recomendado)
```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
sudo tailscale serve --bg 3000      # opcional: endereço https://<nome-do-pi>.<sua-rede>.ts.net
```
(se o `serve` pedir, ative HTTPS no painel do Tailscale — ele mostra o link).
Instale o app **Tailscale** nos dois celulares (mesma conta, ou compartilhe a máquina com a conta da outra pessoa pelo painel do Tailscale).
Abra `https://<nome-do-pi>.<sua-rede>.ts.net` (ou `http://<nome-do-pi>:3000`). Nada fica exposto na internet.

**B) Cloudflare Tunnel — link público com HTTPS, sem abrir portas no roteador**
Precisa de um domínio gerenciado pela Cloudflare (conta gratuita).
```bash
# Pi 64 bits (em 32 bits troque arm64 por armhf)
curl -L -o cloudflared.deb https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64.deb
sudo dpkg -i cloudflared.deb
```
No painel **Cloudflare One / Zero Trust → Networks → Connectors → Cloudflare Tunnel**, crie um túnel (tipo *Cloudflared*), escolha Debian/arm64 e rode no Pi
o comando `sudo cloudflared service install <token>` que o painel mostrar. Depois, no túnel, publique uma aplicação/*public hostname*
(ex.: `financas.seudominio.com`) apontando para `http://localhost:3000`.
Depois coloque no `.env` do Pi: `PUBLIC_URL=https://financas.seudominio.com` (usado nos links de convite) e reinicie o serviço.

> Para testar sem domínio: `cloudflared tunnel --url http://localhost:3000` gera um endereço `https://…trycloudflare.com` temporário.

**Segurança:** faça a primeira configuração (criar o acesso) **antes** de expor o Pi na internet, ou defina `SETUP_TOKEN` no `.env`
— assim ninguém mais consegue “pegar” a instalação. Depois que a conta existe, novos acessos só entram por convite.

---

## Vercel (sem servidor em casa)

1. Suba esta pasta para um repositório no GitHub.
2. Na Vercel: **Add New → Project → Import** o repositório. Não precisa mudar nada (o `vercel.json` já configura tudo; *framework* “Other”, sem build).
3. Banco de dados: no projeto, aba **Storage** → **Neon (Postgres)** → crie o banco. Em **Allowed Environments**, deixe **All environments**.
   Na página do banco, aba **Projects** → **Connect Project** → escolha este projeto → **Connect Project**. Isso cria a variável `DATABASE_URL` no projeto.
4. Abra o **projeto** (não o banco) → **Settings** → **Environment Variables**: confira que `DATABASE_URL` aparece e adicione `SETUP_TOKEN`
   com um código só seu (protege a instalação enquanto ela ainda não foi configurada).
5. **Deployments** → no último deploy, menu **⋯** → **Redeploy** (variáveis novas só valem em um novo deploy).
   Para conferir, abra `https://seu-projeto.vercel.app/api/health`: deve aparecer `"db":"postgres"`.
6. Abra o endereço `https://seu-projeto.vercel.app`, crie o acesso (informando o código do passo 4) e convide a outra pessoa.

Os planos gratuitos da Vercel e do Neon atendem bem um casal. Na Vercel a sincronização é por consulta (~3 s); no Pi é instantânea.

---

## Primeiros passos no app

1. **Nossa renda** — confira o salário de cada um (o lápis no card “Saldo previsto” também edita) e o valor do “dia a dia”.
2. **Contas da casa** — cadastre aluguel, condomínio, luz… escolhendo se é **da casa** (dividida) ou **pessoal**, quem paga e o dia do vencimento.
3. **Cartões** — cadastre os cartões (dia de fechamento e vencimento, limite) e lance as compras, à vista ou parceladas. Se preferir não lançar compra por compra, use **Ajustar valor** na fatura.
4. **Nossa casa** — escolha como dividem (meio a meio, pela renda ou personalizado). O card “Divisão da casa” mostra quem devolve quanto no fim do mês.
5. **Gastos por categoria** (página inicial) — toque em **Definir planejado** e preencha quanto quer gastar por mês em cada categoria (vale a partir do mês aberto).
   O **real** soma as contas do mês, as compras no cartão e os gastos lançados. Compras no cartão contam **no mês em que foram feitas** (parceladas: uma parcela por mês);
   se preferir pelo mês da fatura, troque na mesma tela.
6. Começou com os dados de exemplo? Em **Nossa renda → Dados → Apagar tudo** você limpa e começa do zero (as pessoas e os logins continuam).

## Agentes de IA (Muse, Claude…) — MCP

O Duo Finn tem um **servidor MCP** embutido: agentes de IA conectam nele com o seu login e passam a consultar e lançar
nas finanças da casa. No app, a tela **Integrações** (barra lateral, em Ajustes) mostra o endereço, o passo a passo e quem está conectado.

**Endereço do conector:** `https://seu-endereço/api/mcp` — por exemplo `https://seu-projeto.vercel.app/api/mcp`.

**Muse (inclusive pelo WhatsApp):** no app do Muse, **Configurações → Conectores → Conectores personalizados** → cole o endereço →
entre com seu e-mail e senha do Duo Finn → **Permitir**. Depois é só mandar: *“lança 87,30 de mercado no Duo Finn”*.

**Claude:** **Personalizar → Conectores → Adicionar conector personalizado** → cole o endereço → **Conectar** → entre e **Permitir**.

Qualquer outro agente compatível com MCP funciona do mesmo jeito (login OAuth). Para automações que pedem uma chave
(n8n, scripts), gere um **token pessoal** em Integrações e envie no cabeçalho `Authorization: Bearer <token>`.

**O que o agente pode fazer**

| Ferramenta | Para quê |
|---|---|
| `ver_contexto` | pessoas, cartões (fechamento, fatura aberta, limite), categorias e a data de hoje |
| `resumo_do_mes` | renda, sobra prevista de cada um, contas pagas/pendentes/atrasadas, faturas, acerto do casal, reserva |
| `listar_contas` · `ver_fatura` · `listar_lancamentos` | contas do mês, fatura de um cartão (com parcelas e assinaturas), gastos/receitas/compras com busca |
| `gastos_por_categoria` | planejado × real × diferença por categoria (“quanto ainda posso gastar de mercado?”) |
| `lancar_gasto` · `lancar_receita` | gasto no Pix/débito/dinheiro (sai do “dia a dia”) e receita avulsa |
| `lancar_compra_cartao` | compra à vista ou parcelada — a fatura certa sai do dia de fechamento do cartão |
| `adicionar_assinatura` | cobrança mensal sem fim no cartão |
| `marcar_conta_paga` | marca/desmarca uma conta ou fatura pelo nome (“luz”, “fatura do nubank”) |
| `desfazer_lancamento` | apaga algo que **um agente** lançou (o que foi lançado no app não pode ser apagado por aqui) |
| `importar_compras_cartao` | importa várias compras de uma vez sem duplicar (cada uma com um `id_externo`), e separa as que parecem já lançadas à mão |

Exemplos: *“quanto sobra pra mim esse mês?”*, *“paguei a luz”*, *“comprei um tênis de 600 em 3x no Nubank”*,
*“assinei o Spotify Família, 34,90 no Itaú”*, *“o que tem na fatura do Santander de janeiro?”*, *“desfaz o último lançamento”*.

**Segurança**
- Cada pessoa conecta com o **próprio login** e escolhe o acesso: **Ver e lançar** ou **Só ver**. A tela mostra para qual site você vai voltar.
- O pedido de conexão só pode ser aprovado no mesmo navegador em que começou (um link repassado não funciona).
- Login OAuth 2.1 com PKCE; tokens guardados só como *hash*; o acesso vence em 1 hora e é renovado sozinho (sem uso por 90 dias, expira).
- Tudo o que o agente faz passa pela mesma validação do app, aparece na hora para os dois, no **sino** e no histórico (“Claude lançou um gasto: Mercado (R$ 87,30)”).
- **Desconectar** em Integrações corta o acesso na hora (qualquer um dos dois pode desconectar qualquer conexão da casa).

**No Raspberry Pi** os agentes acessam pela internet, a partir da nuvem deles: o Duo Finn precisa de um endereço público com
HTTPS (Cloudflare Tunnel, acima, ou `tailscale funnel 3000`). Tailscale privado ou IP da rede de casa não servem para isso.
Coloque esse endereço em `PUBLIC_URL` no `.env`.

## Backup

- **No app:** Nossa renda → Dados → **Baixar backup** (arquivo `.json`) e **Restaurar backup**.
- **No Pi:** o servidor faz um backup automático por dia em `data/backups` (guarda os últimos 14; mude com `BACKUP_KEEP`). Manual: `npm run backup`.
- Para restaurar o banco inteiro do Pi: pare o serviço, copie um arquivo de `data/backups` por cima de `data/duofinn.db` e inicie de novo.

## Atualizar

- **Pi:** copie os arquivos novos (ou `git pull`), depois `npm ci --omit=dev && sudo systemctl restart duofinn`.
- **Vercel:** faça *push* no GitHub — o deploy é automático.

## Esqueci a senha

No Pi (dentro da pasta do projeto): `npm run reset-password -- email@exemplo.com`.
Na Vercel: rode o mesmo comando no seu computador com a string do Neon: `DATABASE_URL="postgres://…" npm run reset-password -- email@exemplo.com`.

## Configurações (`.env`)

| Variável | Para quê | Padrão |
|---|---|---|
| `PORT` | porta do servidor local | `3000` |
| `DATA_DIR` | pasta do SQLite e dos backups | `./data` |
| `DATABASE_URL` | usa Postgres em vez de SQLite (obrigatório na Vercel) | — |
| `SETUP_TOKEN` | código exigido na primeira configuração | — |
| `PUBLIC_URL` | endereço público (links de convite e conector dos agentes de IA) | detectado |
| `APP_TIMEZONE` | fuso usado como “hoje” pelos agentes de IA | `America/Sao_Paulo` |
| `BACKUP_KEEP` | quantos backups diários manter no Pi (`0` desliga) | `14` |

## Estrutura

```
public/            app (HTML, CSS, JS em módulos — sem etapa de build)
  js/data/         modelo de domínio (cálculos) e store de sincronização
  js/pages/        telas · js/app/ barra lateral, formulários, ações
  js/shared/       operações e dados de exemplo (usados no navegador e no servidor)
src/server/        API (um handler para Pi e Vercel), autenticação, validação, bancos,
                   login dos agentes (oauth.js) e servidor MCP (mcp.js, tools.js)
api/index.js       entrada da Vercel
scripts/           autoteste, estresse, backup, redefinir senha
deploy/            instalador do Raspberry Pi (systemd)
```

Licenças de terceiros em [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
