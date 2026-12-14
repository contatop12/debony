/**
 * Teste da primeira dobra da home num Chrome real.
 *
 * - Copy, H1 único e destinos dos CTAs (orçamento = página do formulário).
 * - Cabeçalho branco no topo, hero logo abaixo dele e cabeçalho escuro por cima
 *   do hero depois de rolar.
 * - Vídeo de fundo: arquivo largo no computador e recorte em retrato (mais leve)
 *   até 780px; pedido depois do load, entra quando toca, pausa pelo botão (e a
 *   pausa sobrevive à troca de aba), pausa fora da tela; com autoplay bloqueado
 *   ou arquivo com erro fica a foto; troca de arquivo quando a largura muda.
 * - Rede: com "reduzir movimento" nenhum vídeo é pedido (computador e celular).
 * - Vitrine: avanço automático, setas, seleção direta, volta da 8 para a 1,
 *   teclado, gesto no celular, pausa no hover, no foco de teclado, fora da tela
 *   e pelo botão (respeitada depois de trocar de aba), cenas carregadas só
 *   quando necessário e item ativo visível na faixa.
 * - Sem o link secundário "Explorar máquinas e peças": o hero tem um só CTA.
 * - 360, 390, 768, 1024 e 1440 px: sem rolagem lateral, CTA na primeira tela em
 *   390 × 844, nada cortado; CLS durante as trocas. No celular o botão do vídeo
 *   não cobre o texto, o CTA nem a vitrine.
 * - Contraste do título e da descrição em vários quadros do vídeo e sobre a
 *   foto, em 1440, 1024 e 390 px, medido nos pixels de fundo.
 * - Fonte reserva (Arial e Roboto ajustadas): mesmo layout que a Montserrat, para
 *   o hero não pular quando a fonte do Google chega.
 *
 * Uso: node tools/test-hero.mjs [baseUrl] [pastaDosPrints]
 */

import puppeteer from 'puppeteer-core';
import sharp from 'sharp';

const BASE = (process.argv[2] ?? 'http://127.0.0.1:8905').replace(/\/$/, '') + '/';
const PRINTS = process.argv[3];
const CHROME = String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`;
const HEADER = '.elementor-element-2f0ffc7';
const DURACAO = 6200;

const resultados = [];
const check = (nome, ok, detalhe = '') => {
  resultados.push(ok);
  console.log(`${ok ? 'PASS' : 'FALHOU'}  ${nome}${detalhe ? `  — ${detalhe}` : ''}`);
};
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

async function abrir(browser, { largura, altura, movimento = 'no-preference', mobile = false, antes } = {}) {
  const page = await browser.newPage();
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: movimento }]);
  await page.setViewport({ width: largura, height: altura, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
  const pedidos = [];
  page.on('request', (r) => pedidos.push(r.url()));
  await page.evaluateOnNewDocument(() => {
    window.__cls = 0;
    new PerformanceObserver((lista) => {
      for (const e of lista.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  if (antes) await antes(page);
  await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
  await page.evaluate(() => document.querySelector('.cky-consent-container')?.remove());
  return { page, pedidos };
}

const vitrine = (page) =>
  page.evaluate(() => ({
    contador: document.querySelector('.debony-vitrine__contador').textContent,
    titulo: document.querySelector('.debony-vitrine__titulo').textContent,
    estado: document.querySelector('[data-acao="pausar"]').dataset.estado,
    rotulo: document.querySelector('[data-acao="pausar"]').getAttribute('aria-label'),
  }));

const video = (page) =>
  page.evaluate(() => {
    const v = document.querySelector('.debony-hero__video');
    const b = document.querySelector('.debony-hero__controle-video');
    return { src: v.getAttribute('src'), tocando: v.classList.contains('is-tocando'), pausado: v.paused, botao: !b.hidden, rotulo: b.getAttribute('aria-label') };
  });

/** Simula trocar de aba e voltar: o código lê document.hidden no visibilitychange. */
async function trocarDeAba(page) {
  for (const oculto of [true, false]) {
    await page.evaluate((oculto) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => oculto });
      document.dispatchEvent(new Event('visibilitychange'));
    }, oculto);
    await espera(300);
  }
}

async function esperarAte(page, fn, arg, ms) {
  try {
    await page.waitForFunction(fn, { timeout: ms }, arg);
    return true;
  } catch {
    return false;
  }
}

const tocandoVideo = (page, ms = 10000) =>
  esperarAte(page, () => document.querySelector('.debony-hero__video').classList.contains('is-tocando'), undefined, ms);

const clicar = async (page, seletor) => {
  await page.click(seletor);
  await espera(900); // carga da cena + entrada
};

const ehVideo = (url) => /\.mp4(\?|$)/.test(url);
/** Nome do arquivo, sem a pasta e sem o ?v= de versão. */
const nomeArquivo = (url) => url.split('/').pop().split('?')[0];

/**
 * Quando o vídeo foi pedido, em relação ao load. O Chrome só registra a entrada
 * do .mp4 no Resource Timing quando o download termina, e com o CDN frio isso
 * pode vir depois de o vídeo começar a tocar: espera a entrada aparecer.
 */
async function temposDoVideo(page) {
  await esperarAte(page, () => performance.getEntriesByType('resource').some((r) => /\.mp4/.test(r.name)), undefined, 20000);
  return page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0];
    const mp4 = performance.getEntriesByType('resource').find((r) => /\.mp4/.test(r.name));
    return { load: nav.loadEventEnd, video: mp4?.startTime };
  });
}

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new' });

// ---------------------------------------------------------------------------
// Computador, com movimento
{
  console.log('\n# Computador 1440 × 900');
  const { page, pedidos } = await abrir(browser, { largura: 1440, altura: 900 });

  const copy = await page.evaluate(() => ({
    h1s: [...document.querySelectorAll('h1')].map((h) => h.textContent.trim()),
    descricao: document.querySelector('.debony-hero__descricao').textContent,
    cta: [document.querySelector('.debony-hero__cta').textContent, document.querySelector('.debony-hero__cta').getAttribute('href')],
    linksNoHero: [...document.querySelectorAll('.debony-hero__copy a')].map((a) => a.textContent.trim()),
    explorar: document.querySelector('[data-debony="hero"]').textContent.includes('Explorar máquinas'),
    cabecalhoCta: document.querySelector('.elementor-element-2f8444d a').getAttribute('href'),
  }));
  check('um único H1, com a copy nova', copy.h1s.length === 1 && copy.h1s[0] === 'Usinagem de precisão para peças sob desenho', JSON.stringify(copy.h1s));
  check('descrição', copy.descricao === 'Fabricamos componentes conforme as especificações do seu projeto, com controle dimensional e rastreabilidade.');
  check('CTA principal leva ao mesmo destino de orçamento do cabeçalho', copy.cta[0] === 'Solicitar orçamento' && copy.cta[1] === copy.cabecalhoCta, `${copy.cta[1]} = ${copy.cabecalhoCta}`);
  check('sem o link "Explorar máquinas e peças": um só CTA no texto do hero', !copy.explorar && copy.linksNoHero.length === 1, JSON.stringify(copy.linksNoHero));
  check('sem o seletor "Ver fundo com foto" da prévia', !(await page.evaluate(() => document.body.innerText.includes('Ver fundo com'))));

  const topo = await page.evaluate((HEADER) => {
    const h = document.querySelector(HEADER).getBoundingClientRect();
    const hero = document.querySelector('[data-debony="hero"]').getBoundingClientRect();
    return { hb: h.bottom, ht: hero.top, contraste: document.querySelector(HEADER).dataset.contraste };
  }, HEADER);
  check('hero começa logo abaixo do cabeçalho', Math.abs(topo.hb - topo.ht) < 1, `${topo.hb} / ${topo.ht}`);
  check('cabeçalho branco no topo', topo.contraste === 'claro', topo.contraste);

  // Vídeo
  check('vídeo toca no computador', await tocandoVideo(page));
  check('computador usa o vídeo largo', nomeArquivo((await video(page)).src ?? '') === 'fabrica.mp4', (await video(page)).src);
  const tempos = await temposDoVideo(page);
  check('vídeo pedido só depois do load', tempos.video > tempos.load, `load ${tempos.load.toFixed(0)}ms, vídeo ${tempos.video?.toFixed(0)}ms`);
  let v = await video(page);
  check('botão de pausa do vídeo visível e rotulado', v.botao && v.rotulo === 'Pausar vídeo de fundo');
  await page.click('.debony-hero__controle-video');
  await espera(300);
  v = await video(page);
  check('botão pausa o vídeo', v.pausado && v.rotulo === 'Reproduzir vídeo de fundo');
  await trocarDeAba(page);
  check('pausa do vídeo respeitada depois de trocar de aba', (await video(page)).pausado);
  await page.click('.debony-hero__controle-video');
  await espera(500);
  check('botão retoma o vídeo', !(await video(page)).pausado);

  // Vitrine: avanço automático
  let s = await vitrine(page);
  check('vitrine começa na cena 1, rodando', s.contador === '01 / 08' && s.estado === 'tocando', `${s.contador} ${s.estado}`);
  await page.mouse.move(5, 890);
  const avancou = await esperarAte(page, () => document.querySelector('.debony-vitrine__contador').textContent === '02 / 08', undefined, DURACAO + 2500);
  check('avança sozinha para a cena 2', avancou);
  const pedidosCenas = (n) => pedidos.some((u) => u.includes(`cena-${n}`));
  check('cena 3 pré-carregada antes da troca', pedidosCenas('03'));
  check('cenas distantes não carregadas', !pedidosCenas('05') && !pedidosCenas('07'));

  // Cabeçalho por cima do hero, na faixa acima da vitrine (sobre o palco claro
  // da vitrine ele fica claro, que é o certo).
  await page.evaluate(() => window.scrollTo(0, 100));
  const escureceu = await esperarAte(page, (h) => document.querySelector(h).dataset.contraste === 'escuro', HEADER, 4000);
  const lum = await page.evaluate((h) => document.querySelector(h).dataset.luminancia, HEADER);
  check('cabeçalho escuro por cima do véu do hero', escureceu, `luminância ${lum}`);

  // Fora da tela: vídeo e vitrine param
  await page.evaluate(() => window.scrollTo(0, 2400));
  await espera(800);
  s = await vitrine(page);
  check('vídeo pausa com o hero fora da tela', (await video(page)).pausado);
  await espera(DURACAO + 800);
  check('vitrine não avança com o hero fora da tela', (await vitrine(page)).contador === s.contador, (await vitrine(page)).contador);
  await page.evaluate(() => window.scrollTo(0, 0));
  await espera(800);
  check('vídeo volta a tocar com o hero na tela', !(await video(page)).pausado);

  // Controles
  const antes = (await vitrine(page)).contador;
  const n = Number(antes.slice(0, 2));
  await clicar(page, '[data-acao="proximo"]');
  check('seta "próximo"', (await vitrine(page)).contador.startsWith(String(n + 1).padStart(2, '0')), (await vitrine(page)).contador);
  await clicar(page, '[data-acao="anterior"]');
  check('seta "anterior"', (await vitrine(page)).contador === antes, (await vitrine(page)).contador);
  await clicar(page, '.debony-vitrine__opcao[data-indice="7"]');
  s = await vitrine(page);
  check('seleção direta da cena 8', s.contador === '08 / 08' && s.titulo === 'Torno automático CNC', `${s.contador} ${s.titulo}`);
  const visivelNaFaixa = await page.evaluate(() => {
    const faixa = document.querySelector('.debony-vitrine__opcoes').getBoundingClientRect();
    const ativo = document.querySelector('.debony-vitrine__opcao[aria-current="true"]').getBoundingClientRect();
    return ativo.left >= faixa.left - 1 && ativo.right <= faixa.right + 1;
  });
  await espera(500);
  check('item ativo visível na faixa de seleção', visivelNaFaixa);
  await clicar(page, '[data-acao="proximo"]');
  s = await vitrine(page);
  check('da cena 8 volta para a cena 1', s.contador === '01 / 08' && s.titulo === 'Peças usinadas sob desenho', `${s.contador} ${s.titulo}`);

  // Hover pausa a rotação; ao sair, retoma.
  const box = await page.$eval('.debony-vitrine__palco', (el) => { const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await page.mouse.move(box.x, box.y);
  s = await vitrine(page);
  await espera(DURACAO + 800);
  check('mouse em cima pausa a rotação', (await vitrine(page)).contador === s.contador);
  await page.mouse.move(5, 890);
  check('ao sair, a rotação retoma', await esperarAte(page, (c) => document.querySelector('.debony-vitrine__contador').textContent !== c, s.contador, DURACAO + 1500));

  // Teclado: Tab até a vitrine, setas trocam a cena, foco pausa a rotação.
  await page.focus('.debony-hero__cta');
  await page.keyboard.press('Tab');
  const foco = await page.evaluate(() => document.activeElement.closest('.debony-vitrine') !== null);
  check('Tab entra na vitrine', foco);
  s = await vitrine(page);
  await page.keyboard.press('ArrowRight');
  await espera(900);
  const depoisSeta = await vitrine(page);
  check('seta do teclado avança', depoisSeta.contador !== s.contador, `${s.contador} → ${depoisSeta.contador}`);
  await page.keyboard.press('ArrowLeft');
  await espera(900);
  check('seta do teclado volta', (await vitrine(page)).contador === s.contador);
  await espera(DURACAO + 800);
  check('foco de teclado pausa a rotação', (await vitrine(page)).contador === s.contador);
  await page.evaluate(() => document.activeElement.blur());

  // Botão de pausa: respeitado depois de trocar de aba e de perder o foco.
  await page.click('[data-acao="pausar"]');
  await page.evaluate(() => document.activeElement.blur());
  await page.mouse.move(5, 890);
  s = await vitrine(page);
  check('botão pausa a vitrine', s.estado === 'pausado' && s.rotulo === 'Reproduzir vitrine');
  await trocarDeAba(page);
  await espera(DURACAO + 800);
  check('pausa manual respeitada após trocar de aba e de foco', (await vitrine(page)).contador === s.contador);
  check('título anunciado (aria-live) com a vitrine parada', (await page.$eval('.debony-vitrine__titulo', (h) => h.getAttribute('aria-live'))) === 'polite');
  await page.click('[data-acao="pausar"]');
  await page.mouse.move(5, 890);
  check('botão retoma a vitrine', await esperarAte(page, (c) => document.querySelector('.debony-vitrine__contador').textContent !== c, s.contador, DURACAO + 1500));

  const cls = await page.evaluate(() => window.__cls);
  check('layout estável durante as trocas (CLS)', cls < 0.01, cls.toFixed(4));
  const lateral = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check('sem rolagem lateral', lateral <= 0, `${lateral}px`);
  await page.close();
}

// ---------------------------------------------------------------------------
// Contraste: fundo atrás do texto em quadros do vídeo e na foto
{
  console.log('\n# Contraste (1440 × 900, 1024 × 768 e celular 390 × 844)');
  const lum = (r, g, b) => {
    const c = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
  };
  const ALVOS = [
    ['título', '.debony-hero__titulo', [255, 255, 255], 3],
    ['descrição', '.debony-hero__descricao', [0xc4, 0xd0, 0xe5], 4.5],
  ];
  for (const [largura, altura, mobile] of [[1440, 900, false], [1024, 768, false], [390, 844, true]]) {
    const { page } = await abrir(browser, { largura, altura, mobile });
    const tocou = await tocandoVideo(page);
    const arquivo = nomeArquivo((await video(page)).src ?? '');
    check(`${largura}px: quadros medidos no vídeo certo`, tocou && arquivo === (largura > 780 ? 'fabrica.mp4' : 'fabrica-celular.mp4'), arquivo);
    // Texto transparente: o print mostra só o fundo atrás dele.
    await page.addStyleTag({ content: '.debony-hero__copy *{color:transparent!important;text-shadow:none!important}.debony-hero__copy svg{visibility:hidden}.debony-whatsapp{display:none!important}' });
    const caixas = await page.evaluate((alvos) => alvos.map(([, sel]) => {
      const r = document.querySelector(sel).getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    }), ALVOS);
    const piores = ALVOS.map(() => Infinity);
    const quadros = ['foto', 0.2, 1.0, 1.8, 2.6, 3.4, 4.2, 5.0];
    for (const t of quadros) {
      await page.evaluate(async (t) => {
        const v = document.querySelector('.debony-hero__video');
        v.pause();
        if (t === 'foto') { v.classList.remove('is-tocando'); v.style.transition = 'none'; return; }
        v.classList.add('is-tocando');
        v.currentTime = t;
        await new Promise((r) => v.addEventListener('seeked', r, { once: true }));
      }, t);
      await espera(150);
      for (const [i, caixa] of caixas.entries()) {
        const png = await page.screenshot({ clip: caixa });
        const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
        const ls = [];
        for (let p = 0; p < data.length; p += info.channels) ls.push(lum(data[p], data[p + 1], data[p + 2]));
        ls.sort((a, b) => a - b);
        const fundo = ls[Math.floor(ls.length * 0.99)]; // 99º percentil: o ponto mais claro, sem ruído
        const [, , cor] = ALVOS[i];
        const texto = lum(...cor);
        piores[i] = Math.min(piores[i], (Math.max(texto, fundo) + 0.05) / (Math.min(texto, fundo) + 0.05));
      }
    }
    ALVOS.forEach(([nome, , , minimo], i) =>
      check(`contraste do ${nome} em ${largura}px, pior quadro`, piores[i] >= minimo, `${piores[i].toFixed(2)}:1 (mínimo ${minimo}:1)`),
    );
    await page.close();
  }
}

// ---------------------------------------------------------------------------
// Computador com "reduzir movimento"
{
  console.log('\n# Computador com reduzir movimento');
  const { page, pedidos } = await abrir(browser, { largura: 1440, altura: 900, movimento: 'reduce' });
  await espera(4000);
  check('vídeo não é pedido', !pedidos.some(ehVideo) && !(await video(page)).src);
  let s = await vitrine(page);
  check('vitrine começa parada', s.estado === 'pausado' && s.contador === '01 / 08');
  await espera(DURACAO - 2000);
  check('sem avanço automático', (await vitrine(page)).contador === '01 / 08');
  await page.click('[data-acao="proximo"]');
  // Lida durante a entrada da cena: depois de 800ms a classe sai e a animação some.
  const anim = await page
    .waitForFunction(() => {
      const img = document.querySelector('.debony-cena.is-entrando img');
      return img && getComputedStyle(img).animationName;
    }, { timeout: 3000 })
    .then((h) => h.jsonValue())
    .catch(() => 'sem entrada');
  await espera(900);
  s = await vitrine(page);
  check('controles manuais funcionam', s.contador === '02 / 08');
  check('transição simplificada (só opacidade)', anim === 'debony-aparecer', anim);
  await page.close();
}

// ---------------------------------------------------------------------------
// Autoplay bloqueado e vídeo com erro: fica a foto
{
  console.log('\n# Autoplay bloqueado e vídeo com erro');
  // O Chrome headless libera vídeo mudo mesmo com --autoplay-policy; a recusa é
  // simulada como o navegador a entrega (Safari em economia de energia, política
  // de empresa): play() rejeitado com NotAllowedError.
  const { page } = await abrir(browser, {
    largura: 1440,
    altura: 900,
    antes: (p) =>
      p.evaluateOnNewDocument(() => {
        HTMLMediaElement.prototype.play = function () {
          return Promise.reject(new DOMException('autoplay bloqueado', 'NotAllowedError'));
        };
      }),
  });
  await espera(5000);
  let v = await video(page);
  const foto = await page.$eval('.debony-hero__foto', (img) => img.complete && img.naturalWidth > 0 && getComputedStyle(img).visibility === 'visible');
  check('autoplay bloqueado: foto continua, vídeo invisível, sem botão', foto && !v.tocando && !v.botao, JSON.stringify(v));
  await page.close();

  const { page: p2 } = await abrir(browser, {
    largura: 1440,
    altura: 900,
    antes: async (p) => {
      await p.setRequestInterception(true);
      p.on('request', (r) => (ehVideo(r.url()) ? r.abort('failed') : r.continue()));
    },
  });
  await espera(5000);
  v = await video(p2);
  check('vídeo com erro: foto continua, sem botão', !v.tocando && !v.botao, JSON.stringify(v));
  await p2.close();
}

// ---------------------------------------------------------------------------
// Celular 390 × 844
{
  console.log('\n# Celular 390 × 844');
  const { page, pedidos } = await abrir(browser, { largura: 390, altura: 844, mobile: true });
  const fundo = await page.$eval('.debony-hero__foto', (img) => img.currentSrc);
  check('fundo usa a foto recortada para celular', fundo.includes('fabrica-mobile'), fundo.split('/').pop());
  check('vídeo toca no celular', await tocandoVideo(page));
  const videos = pedidos.filter(ehVideo).map(nomeArquivo);
  check('celular pede só o recorte em retrato do vídeo', videos.length > 0 && videos.every((n) => n === 'fabrica-celular.mp4'), videos.join(', '));
  const temposCel = await temposDoVideo(page);
  check('vídeo do celular pedido só depois do load', temposCel.video > temposCel.load, `load ${temposCel.load.toFixed(0)}ms, vídeo ${temposCel.video?.toFixed(0)}ms`);
  // O botão do vídeo fica num canto livre: não cobre texto, CTA nem vitrine.
  const sobreposto = await page.evaluate(() => {
    const b = document.querySelector('.debony-hero__controle-video').getBoundingClientRect();
    const hero = document.querySelector('[data-debony="hero"]').getBoundingClientRect();
    const bate = (r) => !(b.right <= r.left || b.left >= r.right || b.bottom <= r.top || b.top >= r.bottom);
    const colide = ['.debony-hero__titulo', '.debony-hero__descricao', '.debony-hero__cta', '.debony-vitrine']
      .filter((s) => bate(document.querySelector(s).getBoundingClientRect()));
    return { colide, dentro: b.top >= hero.top && b.right <= hero.right, tamanho: [b.width, b.height] };
  });
  check('botão do vídeo no celular: dentro do hero, sem cobrir conteúdo, alvo de toque ≥ 44px', sobreposto.colide.length === 0 && sobreposto.dentro && Math.min(...sobreposto.tamanho) >= 44, JSON.stringify(sobreposto));
  await page.tap('.debony-hero__controle-video');
  await espera(300);
  check('toque no botão pausa o vídeo do celular', (await video(page)).pausado);
  await page.tap('.debony-hero__controle-video');
  await espera(500);
  check('toque no botão retoma o vídeo do celular', !(await video(page)).pausado);
  const medidas = await page.evaluate(() => {
    const cta = document.querySelector('.debony-hero__cta');
    const h1 = document.querySelector('.debony-hero__titulo');
    const r = cta.getBoundingClientRect();
    const ordem = ['.debony-hero__titulo', '.debony-hero__descricao', '.debony-hero__cta', '.debony-vitrine'].map((s) => document.querySelector(s).getBoundingClientRect().top);
    return { ctaFundo: r.bottom, ctaCorta: cta.scrollWidth > cta.clientWidth, ctaLinhas: Math.round(r.height / parseFloat(getComputedStyle(cta).lineHeight)), h1Corta: h1.scrollWidth > h1.clientWidth, ordem };
  });
  check('CTA principal na primeira tela', medidas.ctaFundo <= 844, `${medidas.ctaFundo.toFixed(0)}px`);
  check('CTA e título sem corte', !medidas.ctaCorta && !medidas.h1Corta && medidas.ctaLinhas <= 2);
  check('ordem: título, descrição, CTA, vitrine', medidas.ordem.every((y, i, a) => i === 0 || y > a[i - 1]), medidas.ordem.map((y) => y.toFixed(0)).join(' < '));

  // Gesto
  const palco = await page.$eval('.debony-vitrine__palco', (el) => { const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  // Gesto em velocidade de dedo, parando antes de soltar: movimentos instantâneos
  // fazem o Chrome iniciar um "fling", e o toque seguinte só serve para pará-lo.
  const deslizar = async (dx) => {
    await page.touchscreen.touchStart(palco.x, palco.y);
    for (let i = 1; i <= 12; i++) {
      await page.touchscreen.touchMove(palco.x + (dx * i) / 12, palco.y);
      await espera(16);
    }
    await espera(120);
    await page.touchscreen.touchEnd();
    await espera(900);
  };
  const s0 = (await vitrine(page)).contador;
  await deslizar(-120);
  const s1 = (await vitrine(page)).contador;
  check('deslizar para a esquerda avança', s1 !== s0, `${s0} → ${s1}`);
  await deslizar(120);
  check('deslizar para a direita volta', (await vitrine(page)).contador === s0);

  if (PRINTS) await page.screenshot({ path: `${PRINTS}/hero-390.png` });
  const lateral = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check('sem rolagem lateral', lateral <= 0, `${lateral}px`);
  await page.close();

  // Celular com "reduzir movimento": nenhum vídeo, só a foto.
  const { page: p2, pedidos: pedidos2 } = await abrir(browser, { largura: 390, altura: 844, mobile: true, movimento: 'reduce' });
  await espera(4000);
  check('celular com reduzir movimento não pede vídeo', !pedidos2.some(ehVideo) && !(await video(p2)).src);
  await p2.close();

  // Mudar a largura (tablet girado, janela redimensionada) troca o arquivo.
  const { page: p3 } = await abrir(browser, { largura: 1024, altura: 768 });
  await tocandoVideo(p3);
  await p3.setViewport({ width: 700, height: 1000, deviceScaleFactor: 1 });
  const trocou = await esperarAte(p3, () => {
    const v = document.querySelector('.debony-hero__video');
    return /\/fabrica-celular\.mp4(\?|$)/.test(v.getAttribute('src')) && v.classList.contains('is-tocando');
  }, undefined, 10000);
  check('estreitar a janela troca para o vídeo em retrato, que volta a tocar', trocou, (await video(p3)).src);
  await p3.close();
}

// ---------------------------------------------------------------------------
// Larguras
{
  console.log('\n# Larguras');
  for (const [largura, altura, mobile] of [[360, 740, true], [768, 1024, true], [1024, 768, false], [1280, 800, false], [1440, 900, false]]) {
    const { page, pedidos } = await abrir(browser, { largura, altura, mobile });
    await espera(3500);
    const m = await page.evaluate((HEADER) => {
      const cab = document.querySelector(HEADER).getBoundingClientRect();
      const hero = document.querySelector('[data-debony="hero"]').getBoundingClientRect();
      const cta = document.querySelector('.debony-hero__cta').getBoundingClientRect();
      const cortes = [...document.querySelectorAll('.debony-hero__titulo, .debony-hero__descricao, .debony-hero__cta, .debony-vitrine__titulo')]
        .filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className);
      return {
        lateral: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        encaixe: Math.abs(cab.bottom - hero.top),
        ctaFundo: cta.bottom,
        cortes,
      };
    }, HEADER);
    const esperado = largura > 780 ? 'fabrica.mp4' : 'fabrica-celular.mp4';
    const videos = [...new Set(pedidos.filter(ehVideo).map(nomeArquivo))];
    check(`${largura}px: sem rolagem lateral, hero encaixado no cabeçalho, nada cortado`, m.lateral <= 0 && m.encaixe < 1 && m.cortes.length === 0, JSON.stringify(m));
    check(`${largura}px: CTA principal na primeira tela`, m.ctaFundo <= altura, `${m.ctaFundo.toFixed(0)}px de ${altura}`);
    check(`${largura}px: pede só ${esperado}`, videos.length === 1 && videos[0] === esperado, videos.join(', ') || 'nenhum');
    if (PRINTS) await page.screenshot({ path: `${PRINTS}/hero-${largura}.png` });
    await page.close();
  }
}

// ---------------------------------------------------------------------------
// Fonte reserva: enquanto a Montserrat (Google Fonts, display=swap) não chega, o
// hero usa a Arial/Roboto ajustadas de app.css. O layout tem de ser o mesmo,
// senão o hero pula quando a fonte troca (CLS). Simula a espera apontando o hero
// para uma família que não existe seguida da reserva; derrubar o CSS do Google
// não serve, porque numa máquina com a Montserrat instalada o Chrome usaria a local.
{
  console.log('\n# Fonte reserva');
  const PARTES = ['.debony-hero__titulo', '.debony-hero__descricao', '.debony-hero__acoes', '.debony-vitrine', '[data-debony="hero"]'];
  const caixas = (page) =>
    page.evaluate((PARTES) => PARTES.map((s) => {
      const r = document.querySelector(s).getBoundingClientRect();
      return [r.top, r.height, r.width];
    }), PARTES);
  for (const [largura, altura, mobile] of [[360, 740, true], [390, 844, true], [768, 1024, true], [1024, 768, false], [1440, 900, false]]) {
    const { page } = await abrir(browser, { largura, altura, mobile, movimento: 'reduce' });
    await page.evaluate(() => document.fonts.ready);
    const comMontserrat = await caixas(page);
    for (const reserva of ['Debony Montserrat Arial', 'Debony Montserrat Roboto']) {
      await page.evaluate((reserva) => {
        let s = document.getElementById('teste-reserva');
        if (!s) s = document.head.appendChild(Object.assign(document.createElement('style'), { id: 'teste-reserva' }));
        s.textContent = `.debony-hero { font-family: 'Fonte Que Nao Existe', '${reserva}', sans-serif !important; }`;
        void document.body.offsetHeight; // o layout dispara o carregamento da face local
        return document.fonts.ready.then(() => undefined);
      }, reserva);
      const usadas = await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family));
      const comReserva = await caixas(page);
      const maior = Math.max(...comReserva.flatMap((c, i) => c.map((v, j) => Math.abs(v - comMontserrat[i][j]))));
      check(`${largura}px: ${reserva} ocupa o mesmo espaço que a Montserrat`, usadas.includes(reserva) && maior <= 1, `maior diferença ${maior.toFixed(1)}px`);
    }
    await page.close();
  }
}

await browser.close();
const falhas = resultados.filter((r) => !r).length;
console.log(`\n${resultados.length - falhas}/${resultados.length} verificações passaram`);
process.exit(falhas ? 1 : 0);
