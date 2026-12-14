/**
 * Worker do site da Debony no Cloudflare Workers.
 *
 * Arquivos que existem em site/ saem direto do servidor de assets, sem passar
 * por aqui (com _headers e _redirects aplicados). Este código só recebe:
 *
 * - /api/* (run_worker_first): /api/contact é o mesmo handler da Vercel
 *   (api/contact.ts); as variáveis chegam a ele por process.env.
 * - Vídeos .mp4 do hero (run_worker_first): o arquivo vem do servidor de
 *   assets, e aqui ganha suporte a Range (206), que o Safari exige.
 * - O que não bateu com arquivo nenhum. Com html_handling "none", isso inclui
 *   os endereços de pasta — /, /sobre-nos/ e /sobre-nos —, que aqui servem o
 *   index.html da pasta com 200, sem redirecionar, como na Vercel. O resto é 404.
 */

import contato from '../api/contact';

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/contact') return contato.fetch(request);
    if (url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
    if (url.pathname.endsWith('.mp4')) return comIntervalo(request, await env.ASSETS.fetch(request));

    if ((request.method === 'GET' || request.method === 'HEAD') && !temExtensao(url.pathname)) {
      const pasta = url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`;
      const indice = await env.ASSETS.fetch(new Request(new URL(`${pasta}index.html`, url), request));
      if (indice.status !== 404) return indice;
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;

/**
 * Responde pedidos de Range (206) para vídeo. O servidor de assets devolve
 * sempre o arquivo inteiro (200), e o Safari só toca <video> de servidor que
 * aceita Range. O vídeo do hero tem ~600 KB, então cortar em memória é barato.
 */
async function comIntervalo(request: Request, resposta: Response): Promise<Response> {
  const pedido = request.headers.get('Range');
  if (resposta.status !== 200) return resposta;
  const headers = new Headers(resposta.headers);
  headers.set('Accept-Ranges', 'bytes');
  if (!pedido || request.method !== 'GET') return new Response(resposta.body, { status: 200, headers });

  const corpo = await resposta.arrayBuffer();
  const total = corpo.byteLength;
  const m = /^bytes=(\d*)-(\d*)$/.exec(pedido.trim());
  let inicio = NaN;
  let fim = NaN;
  if (m && m[1] !== '') {
    inicio = Number(m[1]);
    fim = m[2] === '' ? total - 1 : Math.min(Number(m[2]), total - 1);
  } else if (m && m[2] !== '') {
    // "bytes=-500": os últimos 500 bytes.
    inicio = Math.max(0, total - Number(m[2]));
    fim = total - 1;
  }
  if (!(inicio <= fim) || inicio >= total) {
    headers.set('Content-Range', `bytes */${total}`);
    headers.delete('Content-Length');
    return new Response(null, { status: 416, headers });
  }
  headers.set('Content-Range', `bytes ${inicio}-${fim}/${total}`);
  headers.set('Content-Length', String(fim - inicio + 1));
  return new Response(corpo.slice(inicio, fim + 1), { status: 206, headers });
}

/** "/foto.webp" tem extensão; "/sobre-nos" e "/sobre-nos/" não. */
function temExtensao(caminho: string): boolean {
  return /\.[a-z0-9]+$/i.test(caminho.slice(caminho.lastIndexOf('/') + 1));
}
