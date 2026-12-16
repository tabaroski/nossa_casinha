// Servidor MCP do Duo Finn (transporte "Streamable HTTP", sem estado): os agentes de IA mandam
// mensagens JSON-RPC por POST em /api/mcp com o token no cabeçalho Authorization. Funciona igual
// na Vercel (função serverless) e no Raspberry Pi. Só oferece ferramentas (tools).
import { json, readText, todayIn } from './http.js';
import { VERSION } from './version.js';
import { TOOLS, TOOL_BY_NAME, ToolError, toolContext } from './tools.js';
import { MutationError } from './mutate.js';

export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const INSTRUCTIONS = `Duo Finn é o painel de finanças de um casal (contas da casa, cartões, renda, gastos do dia a dia e reserva).
- Valores sempre em reais, como número (ex.: 87.30). Datas AAAA-MM-DD; meses AAAA-MM (fatura = mês de vencimento).
- Comece com ver_contexto para saber as pessoas, os cartões e as categorias.
- Orçamento por categoria (planejado × real × diferença, como na página inicial) → gastos_por_categoria.
- Gasto no Pix, débito ou dinheiro → lancar_gasto. No cartão de crédito → lancar_compra_cartao (com parcelas, se houver). Cobrança mensal sem fim → adicionar_assinatura. Receita avulsa → lancar_receita.
- Se a pessoa não disser quem gastou, é quem conectou o agente. Se não disser a data, é hoje.
- Ao lançar, confirme para a pessoa o que foi lançado (o campo "resumo" ajuda) e guarde o id: com ele dá para desfazer (desfazer_lancamento) se ela pedir.
- Ao importar de outra fonte (ex.: extrato do banco), use importar_compras_cartao com id_externo estável; mostre as "parecidas" para a pessoa decidir antes de forçar.
- Tudo o que você lança aparece na hora no app dos dois, com o seu nome no histórico.`;

// limite simples por conexão (por instância): 60 chamadas de ferramenta por minuto
const buckets = new Map();
function allow(grantId) {
  const now = Date.now();
  const b = buckets.get(grantId) || { n: 0, t: now };
  if (now - b.t > 60e3) { b.n = 0; b.t = now; }
  b.n++;
  buckets.set(grantId, b);
  if (buckets.size > 5000) buckets.clear();
  return b.n <= 60;
}

const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const fail = (id, code, message, data) => ({ jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } });

function toolList(agent) {
  return TOOLS.filter((t) => !t.write || agent.canWrite).map((t) => ({
    name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema,
    annotations: { title: t.title, ...t.annotations },
  }));
}

function toolResult(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data, isError: false };
}
function toolError(message) {
  return { content: [{ type: 'text', text: `Erro: ${message}` }], isError: true };
}

export function createMcp({ env, hub, bearer }) {
  async function dispatch(ctx, agent, msg) {
    const { id, method } = msg;
    const params = msg.params && typeof msg.params === 'object' ? msg.params : {};
    switch (method) {
      case 'initialize': {
        const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : null;
        return ok(id, {
          protocolVersion: asked && PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'duo-finn', title: 'Duo Finn', version: VERSION },
          instructions: INSTRUCTIONS,
        });
      }
      case 'ping': return ok(id, {});
      case 'tools/list': return ok(id, { tools: toolList(agent) });
      case 'tools/call': {
        const name = typeof params.name === 'string' ? params.name : '';
        const tool = TOOL_BY_NAME[name];
        if (!tool) return fail(id, -32602, `Ferramenta desconhecida: ${name}`);
        if (tool.write && !agent.canWrite) {
          return ok(id, toolError('Esta conexão é só para consultar. Para lançar, desconecte e conecte de novo escolhendo "Ver e lançar" (Duo Finn → Integrações).'));
        }
        if (!allow(agent.grantId)) return ok(id, toolError('Muitas chamadas em pouco tempo. Espere um minuto e tente de novo.'));
        const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments : {};
        const t = toolContext({ db: ctx.db, hub, agent, today: todayIn(env.APP_TIMEZONE) });
        try {
          return ok(id, toolResult(await tool.run(args, t)));
        } catch (e) {
          if (e instanceof ToolError || e instanceof MutationError) return ok(id, toolError(e.message));
          console.error('[mcp]', name, e);
          return ok(id, toolError('Erro interno ao executar a ferramenta. Tente de novo em instantes.'));
        }
      }
      // não oferecemos estes recursos, mas alguns clientes perguntam mesmo assim
      case 'resources/list': return ok(id, { resources: [] });
      case 'resources/templates/list': return ok(id, { resourceTemplates: [] });
      case 'prompts/list': return ok(id, { prompts: [] });
      case 'logging/setLevel': return ok(id, {});
      default: return fail(id, -32601, `Método não suportado: ${method}`);
    }
  }

  const notAllowed = () => new Response(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Use POST (este servidor MCP não mantém sessão nem fluxo SSE).' } }),
    { status: 405, headers: { allow: 'POST, OPTIONS', 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

  const routes = {
    'POST /api/mcp': async (ctx) => {
      const agent = await bearer(ctx); // 401 com WWW-Authenticate se faltar/for inválido (dispara o login OAuth no agente)
      const pv = ctx.request.headers.get('mcp-protocol-version');
      if (pv && !/^\d{4}-\d{2}-\d{2}$/.test(pv)) return json(fail(null, -32600, `MCP-Protocol-Version inválida: ${pv}`), 400);
      let body;
      try {
        const raw = await readText(ctx.request, 1024 * 1024);
        body = JSON.parse(raw);
      } catch (e) {
        if (e && e.status === 413) return json(fail(null, -32600, 'Mensagem grande demais'), 413);
        return json(fail(null, -32700, 'JSON inválido'), 400);
      }
      const batch = Array.isArray(body);
      const msgs = batch ? body : [body];
      if (!msgs.length || msgs.length > 20) return json(fail(null, -32600, 'Requisição inválida'), 400);
      const out = [];
      for (const msg of msgs) {
        if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') { out.push(fail(msg?.id ?? null, -32600, 'Requisição JSON-RPC inválida')); continue; }
        if (typeof msg.method !== 'string') continue; // resposta do cliente: nada a fazer
        if (msg.id === undefined || msg.id === null) continue; // notificação (ex.: notifications/initialized)
        out.push(await dispatch(ctx, agent, msg));
      }
      if (!out.length) return new Response(null, { status: 202, headers: { 'cache-control': 'no-store' } });
      return json(batch ? out : out[0]);
    },
    'GET /api/mcp': async () => notAllowed(),
    'DELETE /api/mcp': async () => notAllowed(),
  };

  return { routes };
}
