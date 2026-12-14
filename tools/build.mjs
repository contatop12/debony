/**
 * Build do deploy: compila o TypeScript, copia os assets próprios e aplica as
 * customizações nas páginas do mirror. Rotas e cabeçalhos vivem no vercel.json,
 * de onde também saem o _headers e o _redirects do Cloudflare Workers.
 *
 * Uso: node tools/build.mjs [--out site]
 */

import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { cp, readdir, readFile, writeFile } from 'node:fs/promises';

import { dirname, join, posix, relative, resolve, sep } from 'node:path';

import { CENAS, COPY, FUNDO, PASTA as PASTA_HERO } from './hero-cenas.mjs';

/** Dimensões das mídias do hero, gravadas por tools/gerar-hero.mjs (o build não usa sharp). */
const HERO_MIDIA = JSON.parse(readFileSync(new URL('./hero-midia.json', import.meta.url), 'utf8'));

const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const OUT_DIR = resolve(outIndex !== -1 && args[outIndex + 1] ? args[outIndex + 1] : 'site');

const MARKER = 'debony-app';

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else out.push(full);
  }
  return out;
}

/** Caminho relativo, em barras, de um arquivo HTML até um asset do mirror. */
function relFromPage(pageFile, assetFile) {
  let rel = relative(dirname(pageFile), assetFile).split(sep).join('/');
  if (!rel.startsWith('.')) rel = `./${rel}`;
  return rel;
}

/**
 * Um vercel.json malformado só reprova no build da Vercel, depois do push.
 * Conferir aqui troca esse ciclo por um erro imediato.
 */
async function validateVercelConfig(file) {
  let texto;
  try {
    texto = await readFile(file, 'utf8');
  } catch {
    throw new Error('vercel.json não encontrado na raiz do projeto');
  }

  let cfg;
  try {
    cfg = JSON.parse(texto);
  } catch (err) {
    throw new Error(`vercel.json não é JSON válido: ${err.message}`);
  }

  const problemas = [];

  if (cfg.outputDirectory !== 'site') {
    problemas.push(`outputDirectory deveria ser "site", está "${cfg.outputDirectory}"`);
  }

  for (const [i, r] of (cfg.redirects ?? []).entries()) {
    if (!r?.source || !r?.destination) {
      problemas.push(`redirects[${i}]: precisa de "source" e "destination"`);
    }
    if (r?.permanent === undefined && r?.statusCode === undefined) {
      problemas.push(`redirects[${i}]: defina "permanent" ou "statusCode"`);
    }
  }

  for (const [i, h] of (cfg.headers ?? []).entries()) {
    if (!h?.source) problemas.push(`headers[${i}]: precisa de "source"`);
    if (!Array.isArray(h?.headers) || h.headers.length === 0) {
      problemas.push(`headers[${i}]: "headers" precisa ser uma lista não vazia`);
      continue;
    }
    for (const [j, kv] of h.headers.entries()) {
      if (!kv?.key || kv?.value === undefined) {
        problemas.push(`headers[${i}].headers[${j}]: precisa de "key" e "value"`);
      }
    }
  }

  if (problemas.length) {
    console.error('\nvercel.json inválido:');
    for (const p of problemas) console.error(`  ${p}`);
    throw new Error('vercel.json seria recusado no deploy');
  }
  return cfg;
}

/**
 * Padrão de caminho do vercel.json → do Cloudflare (_headers/_redirects).
 * Só os formatos usados aqui; outro formato falha o build em vez de virar uma
 * regra que não casa com nada.
 */
function padraoCloudflare(source) {
  if (source === '/(.*)') return '/*';
  const cf = source.replace(/\/:path\*$/, '/*');
  if (/[:()*]/.test(cf.replace(/\/\*$/, ''))) {
    throw new Error(`vercel.json: padrão "${source}" sem tradução para o Cloudflare em tools/build.mjs`);
  }
  return cf;
}

/**
 * Gera site/_headers e site/_redirects (Cloudflare Workers Static Assets) a
 * partir do vercel.json, para as duas plataformas responderem igual. A
 * Vercel ignora os dois arquivos.
 */
async function gerarRegrasCloudflare(cfg) {
  const aviso = '# Gerado por tools/build.mjs a partir do vercel.json. Não editar: mude o vercel.json.';
  const headers = [aviso, ''];
  for (const regra of cfg.headers ?? []) {
    headers.push(padraoCloudflare(regra.source));
    for (const { key, value } of regra.headers) headers.push(`  ${key}: ${value}`);
    headers.push('');
  }
  // URL de teste <nome>.<subdominio>.workers.dev e prévias de versão: fora dos
  // buscadores, que já indexam o domínio de verdade.
  headers.push('https://:worker.:subdominio.workers.dev/*', '  X-Robots-Tag: noindex', '');

  // Regras fixas antes das com * (o Cloudflare avalia as fixas mais rápido).
  const regras = (cfg.redirects ?? []).map((r) => `${padraoCloudflare(r.source)} ${r.destination} ${r.statusCode ?? (r.permanent ? 308 : 307)}`);
  const redirects = [aviso, ...regras.filter((r) => !r.includes('*')), ...regras.filter((r) => r.includes('*'))];

  await writeFile(join(OUT_DIR, '_headers'), headers.join('\n'));
  await writeFile(join(OUT_DIR, '_redirects'), redirects.join('\n') + '\n');
}

/** Versão curta pelo conteúdo, para furar o cache imutável de /assets quando o arquivo muda. */
function versao(caminhoEmPublic) {
  const conteudo = readFileSync(join('public', ...caminhoEmPublic.split('/')));
  return createHash('sha256').update(conteudo).digest('hex').slice(0, 8);
}

/** Troca só os atributos pedidos numa tag, preservando o resto (class, width, fetchpriority...). */
function comAtributos(tag, atributos) {
  let saida = tag;
  for (const [nome, valor] of Object.entries(atributos)) {
    // Barra dupla obrigatória: em qualquer string JS (aspas ou crase) "\s" vira só
    // "s". O regex deixaria de casar e o atributo novo seria acrescentado ao lado do
    // antigo, duplicando src/srcset na tag.
    const re = new RegExp('\\s' + nome + '="[^"]*"', 'i');
    const novo = valor === null ? '' : ` ${nome}="${valor}"`;
    saida = re.test(saida) ? saida.replace(re, novo) : saida.replace(/\s*\/?>$/, `${novo}$&`);
  }
  return saida;
}

/**
 * Customizações pedidas pelo cliente, aplicadas sobre o mirror.
 *
 * Editar `site/` à mão não adianta: o próximo `npm run mirror` rebaixa as páginas
 * e o conteúdo original volta. Por isso as regras moram aqui, no build.
 *
 * Cada entrada troca `padrao` por `substituto` (vazio = remoção) nas `paginas`
 * listadas, ou em todas com '*'. `substituto` pode ser uma função, chamada a cada
 * ocorrência com a tag encontrada e com `rel()` — que devolve o caminho relativo
 * até um arquivo de `site/` a partir da página atual, já que as páginas ficam em
 * profundidades diferentes.
 *
 * `ausente` é a trava: depois de aplicar o padrão, se a marca ainda estiver na
 * página o build falha. Assim, se o markup mudar na origem e o padrão deixar de
 * casar, aparece um erro — em vez de o conteúdo original reaparecer sem ninguém
 * notar.
 */
const CUSTOMIZACOES = [
  {
    paginas: ['qualidade/index.html'],
    motivo: 'Cliente pediu a remoção da foto do meio do carrossel (2026-09-10)',
    padrao: /\s*<div class="swiper-slide">\s*<img[^>]*ESTRUTURA_JOLUMA-24-1[^>]*>\s*<\/div>/i,
    ausente: 'ESTRUTURA_JOLUMA-24-1',
  },
  {
    paginas: ['qualidade/index.html'],
    motivo: 'Carrossel de /qualidade/ com as 2 fotos restantes centralizadas (2026-09-16)',
    /*
     * Consequência da remoção acima: sobraram 2 slides num carrossel de 3 por vez,
     * e o Swiper os alinhava à esquerda, com um vão de um slide à direita.
     * `centerInsufficientSlides` é a opção do próprio Swiper para isso: centraliza
     * só quando há menos slides que o número por vez. No celular (1 por vez) e
     * entre 568 e 785px (2 por vez) os slides preenchem a linha e nada muda.
     * Só nesta página: /estrutura/ e /sobre-nos/ usam o mesmo carrossel com 5.
     * O padrão aceita a opção já inserida, para o build ser idempotente.
     */
    padrao: /new\s+Swiper\(\s*"\.swiper-sobre"\s*,\s*\{(?:\s*centerInsufficientSlides:\s*true,)?/,
    presente: 'centerInsufficientSlides: true',
    substituto: () => 'new Swiper(".swiper-sobre", { centerInsufficientSlides: true,',
  },
  {
    paginas: ['index.html'],
    motivo: 'Mapa estático de "Nossos produtos percorrem o mundo" trocado pelo GIF animado (2026-09-15)',
    // Casa também o <picture> que este build gerou antes: assim um GIF novo
    // em public/ troca o ?v= mesmo quando a página já foi customizada.
    padrao:
      /<img\b[^>]*Group-41-1\.svg[^>]*>|<picture data-debony="mapa-envios">[\s\S]*?<\/picture>/i,
    ausente: 'Group-41-1.svg',
    substituto: (_tag, { rel }) => {
      const gif = 'assets/img/animacao-envios-brasil.gif';
      const estatico = 'assets/img/animacao-envios-brasil-estatico.webp';
      return (
        '<picture data-debony="mapa-envios">' +
        // Animação em loop contínuo: quem pede menos movimento recebe um quadro parado.
        `<source media="(prefers-reduced-motion: reduce)" srcset="${rel(estatico)}?v=${versao(estatico)}" type="image/webp">` +
        `<img loading="lazy" decoding="async" width="1045" height="636" ` +
        `src="${rel(gif)}?v=${versao(gif)}" class="attachment-large size-large" ` +
        `alt="Mapa com envios a partir do Brasil para as Américas, Europa, África e Ásia">` +
        '</picture>'
      );
    },
  },
  {
    paginas: '*',
    motivo: 'Logo Debony | Joluma trocada pela versão com fundo transparente (2026-09-16)',
    // Cabeçalho e rodapé. Casa também a tag já customizada, para atualizar o ?v=.
    padrao: /<img\b[^>]*(?:FAV-ICON-e1718635038380|data-debony="logo")[^>]*>/gi,
    ausente: 'FAV-ICON-e1718635038380',
    substituto: (tag, { rel }) => {
      const arquivo = (largura) => {
        const caminho = `assets/img/logo-debony-joluma-${largura}.webp`;
        return `${rel(caminho)}?v=${versao(caminho)}`;
      };
      // Só a imagem muda: width, height, class e fetchpriority da tag original
      // ficam, então o layout e a prioridade de carregamento do cabeçalho são mantidos.
      return comAtributos(tag, {
        src: arquivo(511),
        srcset: [200, 300, 511, 1079].map((w) => `${arquivo(w)} ${w}w`).join(', '),
        sizes: '(max-width: 511px) 100vw, 511px',
        alt: 'Debony e Joluma - Usinagem de precisão',
        'data-debony': 'logo',
      });
    },
  },
  {
    paginas: '*',
    motivo: 'Menu do cabeçalho horizontal no computador; hambúrguer só em telas menores (2026-09-16)',
    // Do widget do menu até o fim da <nav> vertical. Fica fora da regex o que vem
    // depois, então a <nav> horizontal gerada antes é recriada a cada build.
    padrao:
      /<div class="[^"]*elementor-element-265527d[^"]*"[^>]*>[\s\S]*?<nav class="elementor-nav-menu--dropdown[^"]*"[^>]*>[\s\S]*?<\/nav>/,
    presente: 'data-debony="menu-horizontal"',
    substituto: (bloco) => montarMenuHorizontal(bloco),
  },
  {
    paginas: ['contato/index.html'],
    motivo: 'Campo de WhatsApp/telefone no formulário de contato (2026-09-23)',
    /*
     * O formulário da origem só pede nome, e-mail e mensagem. Sem telefone, o
     * aviso no grupo sai com "WhatsApp: (nao informado)" e ninguém consegue
     * responder ao lead. O campo entra entre o e-mail e a mensagem, com o mesmo
     * markup dos campos do Elementor, para herdar o estilo do kit.
     * `src/contact-form.ts` lê `form_fields[telefone]` e `api/contact.ts` valida
     * e repassa como `phone` ao webhook.
     * O padrão casa também o campo já inserido, para o build ser idempotente.
     */
    padrao:
      /(?:<div class="[^"]*elementor-field-group-telefone[^"]*"[^>]*>[\s\S]*?<\/div>\s*)?<div class="[^"]*elementor-field-group-message[^"]*"[^>]*>/,
    presente: 'data-debony="telefone"',
    // O que casou termina na abertura do grupo da mensagem (o último <div class=);
    // o que vier antes é um campo de telefone de um build anterior, e é descartado.
    substituto: (bloco) => campoTelefone() + bloco.slice(bloco.lastIndexOf('<div class="')),
  },
  {
    paginas: ['index.html'],
    motivo: 'Nova primeira dobra da home: hero com vídeo da fábrica e vitrine de máquinas e peças (2026-12-14)',
    /*
     * Troca o container do slider Depicter (32fb90d) pelo hero de heroHtml(). O
     * bloco vai até o container seguinte (9a6a536), que fica intacto. O padrão
     * casa também o hero já inserido — delimitado pelo comentário de fechamento —
     * para o build ser idempotente e atualizar o ?v= das mídias.
     */
    padrao:
      /<div class="elementor-element elementor-element-32fb90d\b[\s\S]*?(?=<div class="elementor-element elementor-element-9a6a536\b)|<section data-debony="hero"[\s\S]*?<!-- \/debony-hero -->\s*/,
    ausente: 'depicter-13-section',
    presente: 'data-debony="hero"',
    substituto: (_bloco, { rel }) => heroHtml(rel) + '\n\t\t',
  },
  {
    paginas: ['index.html'],
    motivo: 'Home sem os arquivos do Depicter, que só serviam ao slider antigo (2026-12-14)',
    // CSS do player, fonte Open Sans 800 e CSS do slider 13, config e player JS.
    padrao:
      /\s*<link\b[^>]*\bid='depicter[^']*'[^>]*>|\s*<script id="depicter--player-js-before">[\s\S]*?<\/script>|\s*<script id="depicter--player-js"[^>]*><\/script>/g,
    ausente: 'depicter',
  },
  {
    paginas: ['index.html'],
    motivo: 'Preload da foto de fundo do hero, o maior elemento da primeira tela (2026-12-14)',
    // Logo depois do viewport: a foto começa a baixar junto com o CSS, sem esperar o
    // parser chegar ao <body>. Casa os preloads de um build anterior para trocá-los.
    padrao: /(<meta name="viewport"[^>]*>)(?:\s*<link rel="preload" as="image" data-debony="hero-fundo"[^>]*>)*/,
    presente: 'data-debony="hero-fundo"',
    substituto: (bloco, { rel }) => {
      const viewport = /<meta name="viewport"[^>]*>/.exec(bloco)[0];
      const f = fundoHero(rel);
      return (
        viewport +
        `\n\t<link rel="preload" as="image" data-debony="hero-fundo" media="${f.mobileMedia}" href="${f.mobile}" fetchpriority="high">` +
        `\n\t<link rel="preload" as="image" data-debony="hero-fundo" media="${f.desktopMedia}" href="${f.desktopSrc}" imagesrcset="${f.desktopSrcset}" imagesizes="100vw" fetchpriority="high">`
      );
    },
  },
];

// ---------------------------------------------------------------------------
// Primeira dobra da home

/** Até esta largura o hero empilha (título, descrição, CTAs, vitrine) e não usa vídeo. */
const HERO_EMPILHA_ATE = 780;

const escapar = (texto) =>
  String(texto).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function midiaHero(rel, arquivo) {
  const caminho = `${PASTA_HERO}/${arquivo}`;
  const d = HERO_MIDIA[arquivo];
  if (!d) throw new Error(`hero: ${arquivo} sem dimensões em tools/hero-midia.json — rode tools/gerar-hero.mjs`);
  return { url: `${rel(caminho)}?v=${versao(caminho)}`, largura: d.largura, altura: d.altura };
}

/** URLs da foto de fundo, usadas no <picture> e nos preloads (precisam ser idênticas). */
function fundoHero(rel) {
  const desktop = FUNDO.foto.desktop.map((w) => midiaHero(rel, `fabrica-${w}.webp`));
  return {
    mobile: midiaHero(rel, 'fabrica-mobile.webp').url,
    mobileMedia: `(max-width: ${HERO_EMPILHA_ATE}px)`,
    desktopMedia: `(min-width: ${HERO_EMPILHA_ATE + 1}px)`,
    desktopSrc: desktop[0].url,
    desktopSrcset: desktop.map((m) => `${m.url} ${m.largura}w`).join(', '),
    desktop,
  };
}

const ICONES = {
  seta: '<svg width="12" height="11" viewBox="0 0 12 11" fill="none" aria-hidden="true"><path d="M1 .5h10m0 0v10m0-10L1 10.5" stroke="currentColor" stroke-width="1.4"/></svg>',
  pausar: '<svg class="debony-icone-pausar" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 3h2.4v10H4.5zm4.6 0h2.4v10H9.1z" fill="currentColor"/></svg>',
  tocar: '<svg class="debony-icone-tocar" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 2.8 13 8l-8 5.2z" fill="currentColor"/></svg>',
  anterior: '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true"><path d="M15 9H3m0 0 5-5M3 9l5 5" stroke="currentColor" stroke-width="1.8"/></svg>',
  proximo: '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true"><path d="M3 9h12m0 0-5-5m5 5-5 5" stroke="currentColor" stroke-width="1.8"/></svg>',
};

/**
 * Hero da home: foto da fábrica (vídeo entra por cima no computador, via
 * src/hero.ts), copy com os CTAs e a vitrine de processos.
 *
 * A primeira cena vai no HTML. As demais ficam em <template>: as imagens só são
 * pedidas quando src/hero.ts clona o conteúdo, uma cena antes da troca. Sem JS,
 * a primeira cena aparece normalmente.
 */
function heroHtml(rel) {
  const total = CENAS.length;
  const dois = (n) => String(n).padStart(2, '0');
  const f = fundoHero(rel);
  const video = midiaHero(rel, FUNDO.video.arquivo);
  const maior = f.desktop.at(-1);

  const img = (arquivo, alt) => {
    const m = midiaHero(rel, arquivo);
    return `<img src="${m.url}" width="${m.largura}" height="${m.altura}" alt="${escapar(alt)}" decoding="async">`;
  };

  const cenas = CENAS.map((cena, i) => {
    const tipo = cena.fotos
      ? `debony-cena--foto${cena.fotos.length > 1 ? ' debony-cena--triptico' : ''}`
      : 'debony-cena--tecnica';
    const conteudo = cena.fotos
      ? cena.fotos.map((foto) => img(foto.arquivo, foto.alt)).join('')
      : `<div class="debony-cena__maquina">${img(cena.maquina.arquivo, `Equipamento: ${cena.titulo}`)}</div>` +
        `<div class="debony-cena__pecas">${img(cena.pecas.arquivo, `Peças fabricadas: ${cena.titulo}`)}</div>`;
    const ativa = i === 0;
    return (
      `<div class="debony-cena ${tipo}${ativa ? ' is-ativa' : ''}" id="debony-cena-${i + 1}" role="group" ` +
      `aria-roledescription="slide" aria-label="${i + 1} de ${total}: ${escapar(cena.titulo)}" ` +
      `data-titulo="${escapar(cena.titulo)}"${ativa ? '' : ' hidden'}>` +
      (ativa ? conteudo : `<template>${conteudo}</template>`) +
      '</div>'
    );
  }).join('\n');

  const opcoes = CENAS.map(
    (cena, i) =>
      `<button type="button" class="debony-vitrine__opcao" data-indice="${i}" aria-controls="debony-cena-${i + 1}" ` +
      `aria-current="${i === 0}">${escapar(cena.rotulo)}</button>`,
  ).join('');

  return `<section data-debony="hero" class="debony-hero" aria-labelledby="debony-hero-titulo">
<div class="debony-hero__fundo" aria-hidden="true">
<picture>
<source media="${f.mobileMedia}" srcset="${f.mobile}" width="${FUNDO.foto.mobile.largura}" height="${FUNDO.foto.mobile.altura}">
<img class="debony-hero__foto" src="${f.desktopSrc}" srcset="${f.desktopSrcset}" sizes="100vw" width="${maior.largura}" height="${maior.altura}" alt="" fetchpriority="high">
</picture>
<video class="debony-hero__video" muted loop playsinline preload="none" disablepictureinpicture disableremoteplayback tabindex="-1" data-src="${video.url}"></video>
</div>
<div class="debony-hero__veu" data-fundo="escuro"></div>
<div class="debony-hero__conteudo">
<div class="debony-hero__copy">
<h1 id="debony-hero-titulo" class="debony-hero__titulo">${escapar(COPY.titulo)}</h1>
<p class="debony-hero__descricao">${escapar(COPY.descricao)}</p>
<div class="debony-hero__acoes">
<a class="debony-hero__cta" href="${rel(COPY.ctaPrincipalDestino)}">${escapar(COPY.ctaPrincipal)}</a>
<a class="debony-hero__secundario" href="#vitrine">${escapar(COPY.ctaSecundario)} ${ICONES.seta}</a>
</div>
</div>
<section class="debony-vitrine" id="vitrine" tabindex="-1" aria-roledescription="carrossel" aria-label="Vitrine de máquinas e peças">
<div class="debony-vitrine__palco">
${cenas}
</div>
<div class="debony-vitrine__legenda">
<h2 class="debony-vitrine__titulo" aria-live="off">${escapar(CENAS[0].titulo)}</h2>
<div class="debony-vitrine__controles">
<span class="debony-vitrine__contador">01 / ${dois(total)}</span>
<button type="button" class="debony-vitrine__botao" data-acao="pausar" aria-label="Pausar vitrine">${ICONES.pausar}${ICONES.tocar}</button>
<button type="button" class="debony-vitrine__botao" data-acao="anterior" aria-label="Processo anterior">${ICONES.anterior}</button>
<button type="button" class="debony-vitrine__botao" data-acao="proximo" aria-label="Próximo processo">${ICONES.proximo}</button>
</div>
</div>
<div class="debony-vitrine__progresso" aria-hidden="true"><span></span></div>
<div class="debony-vitrine__opcoes" role="group" aria-label="Escolher um processo">${opcoes}</div>
</section>
</div>
<button type="button" class="debony-hero__controle-video" aria-label="Pausar vídeo de fundo" hidden>${ICONES.pausar}${ICONES.tocar}</button>
</section><!-- /debony-hero -->`;
}

/**
 * Até qual breakpoint do Elementor o menu fica no hambúrguer. Acima dele, horizontal.
 * 'tablet' = hambúrguer até 1024px. Ver a nota no README sobre a escolha.
 */
const MENU_HAMBURGUER_ATE = 'tablet';

/**
 * O widget de menu estava com layout "dropdown": o Elementor gera só a lista
 * vertical com o botão, em qualquer tela. O layout horizontal usa uma segunda
 * <nav class="elementor-nav-menu--main">, que o CSS e o JS do Elementor já
 * presentes no mirror sabem exibir, alternar por breakpoint e animar.
 *
 * A lista é copiada da <nav> vertical da própria página, e não escrita aqui: os
 * links são relativos e mudam com a profundidade de cada página, e um item novo
 * no menu da origem entra nas duas versões sozinho.
 */
function montarMenuHorizontal(bloco) {
  const semAnterior = bloco.replace(/<nav data-debony="menu-horizontal"[\s\S]*?<\/nav>/, '');

  // Tag do widget: classe de breakpoint e layout horizontal, lido pelo handler JS.
  const comWidget = semAnterior.replace(/^<div\b[^>]*>/, (abertura) =>
    abertura
      // Trabalha na lista de classes, e não no texto: depois do primeiro build a
      // classe fica logo após class=" (sem espaço antes), e um regex que exigisse
      // espaço não a removeria — cada build acrescentaria mais uma cópia.
      .replace(/class="([^"]*)"/, (_m, classes) => {
        const resto = classes.split(/\s+/).filter((c) => c && !c.startsWith('elementor-nav-menu--dropdown-'));
        return `class="${[`elementor-nav-menu--dropdown-${MENU_HAMBURGUER_ATE}`, ...resto].join(' ')}"`;
      })
      // data-settings é JSON escapado com entidades HTML.
      .replace('&quot;layout&quot;:&quot;dropdown&quot;', '&quot;layout&quot;:&quot;horizontal&quot;'),
  );

  const lista = /<nav class="elementor-nav-menu--dropdown[^"]*"[^>]*>\s*(<ul\b[\s\S]*<\/ul>)\s*<\/nav>/.exec(comWidget)?.[1];
  if (!lista) throw new Error('menu horizontal: lista de itens não encontrada na <nav> vertical');

  const listaHorizontal = lista
    // Ids não podem repetir entre as duas listas.
    .replace(/\sid="([^"]+)"/g, (_m, id) => ` id="${id}-horizontal"`)
    // A lista vertical fica escondida no computador e por isso tira os links do
    // Tab. A horizontal é a visível: precisa ser navegável pelo teclado.
    .replace(/\stabindex="-1"/g, '');

  const nav =
    '<nav data-debony="menu-horizontal" aria-label="Menu principal" ' +
    'class="elementor-nav-menu--main elementor-nav-menu__container elementor-nav-menu--layout-horizontal e--pointer-underline e--animation-fade">' +
    listaHorizontal +
    '</nav>';

  // Antes do botão, na mesma posição em que o Elementor põe a <nav> horizontal.
  return comWidget.replace('<div class="elementor-menu-toggle"', (botao) => nav + botao);
}

/**
 * Campo de telefone do formulário de contato, no markup que o Elementor usa para
 * os outros campos (mesmas classes, então herda o estilo do kit). `type="tel"` e
 * `inputmode="tel"` abrem o teclado numérico no celular; `autocomplete="tel"`
 * deixa o navegador preencher. Obrigatório: é o dado que faltava para responder.
 * A máscara (11) 98765-4321 e o limite de 11 dígitos vêm de src/phone-mask.ts
 * (sem maxlength: ele barraria o 12.º dígito antes de a máscara descartar o +55).
 */
function campoTelefone() {
  return (
    '<div class="elementor-field-type-tel elementor-field-group elementor-column elementor-field-group-telefone elementor-col-100 elementor-field-required" data-debony="telefone">\n' +
    '\t<label for="form-field-telefone" class="elementor-field-label">Seu WhatsApp ou telefone</label>\n' +
    '\t<input size="1" type="tel" name="form_fields[telefone]" id="form-field-telefone" class="elementor-field elementor-size-sm  elementor-field-textual" placeholder="(11) 99999-9999" autocomplete="tel" inputmode="tel" required="required">\n' +
    '</div>\n'
  );
}

async function aplicarCustomizacoes() {
  const todas = (await walk(OUT_DIR))
    .filter((f) => f.endsWith('.html'))
    .map((f) => relative(OUT_DIR, f).split(sep).join('/'));

  for (const { paginas, motivo, padrao, ausente, presente, substituto } of CUSTOMIZACOES) {
    const alvo = paginas === '*' ? todas : paginas;
    let alteradas = 0;

    for (const pagina of alvo) {
      const file = join(OUT_DIR, ...pagina.split('/'));
      let html;
      try {
        html = await readFile(file, 'utf8');
      } catch {
        throw new Error(`customização aponta para página inexistente: ${pagina}`);
      }

      const pastaDaPagina = posix.dirname(pagina);
      const rel = (caminhoEmSite) => {
        const r = posix.relative(pastaDaPagina, caminhoEmSite);
        return r.startsWith('.') ? r : `./${r}`;
      };

      const depois = html.replace(padrao, (tag) =>
        typeof substituto === 'function' ? substituto(tag, { rel }) : (substituto ?? ''),
      );

      // Travas antes de gravar: uma regra que falha não pode deixar a página
      // pela metade em disco.
      if (ausente && depois.includes(ausente)) {
        throw new Error(
          `"${ausente}" ainda aparece em ${pagina}. ` +
            `O markup da origem provavelmente mudou e o padrão da customização não casa mais.`,
        );
      }
      if (presente && !depois.includes(presente)) {
        throw new Error(
          `"${presente}" não aparece em ${pagina}. ` +
            `O padrão da customização não casou — o markup da origem provavelmente mudou.`,
        );
      }

      if (depois !== html) {
        await writeFile(file, depois);
        alteradas++;
      }
    }

    if (alteradas) console.log(`${motivo} — ${alteradas} página(s)`);
  }
}

async function main() {
  // 1. TypeScript -> bundle único, sem dependências externas.
  const result = await build({
    entryPoints: ['src/main.ts'],
    outfile: join(OUT_DIR, 'assets', 'js', 'app.js'),
    bundle: true,
    minify: true,
    format: 'iife',
    target: ['es2019'],
    sourcemap: true,
    logLevel: 'warning',
    metafile: true,
  });
  const bundleBytes = Object.values(result.metafile.outputs).reduce((n, o) => n + o.bytes, 0);

  // 2. CSS próprio para a raiz do output; rotas e cabeçalhos vêm do vercel.json
  //    (na Vercel, direto; no Cloudflare, pelo _headers e _redirects gerados).
  await cp('public', OUT_DIR, { recursive: true });
  await gerarRegrasCloudflare(await validateVercelConfig('vercel.json'));

  // 3. Customizações pedidas pelo cliente, antes de injetar os assets.
  await aplicarCustomizacoes();

  // 4. Injeta os assets próprios em cada página.
  const pages = (await walk(OUT_DIR)).filter((f) => f.endsWith('.html'));
  const jsFile = join(OUT_DIR, 'assets', 'js', 'app.js');
  const cssFile = join(OUT_DIR, 'assets', 'css', 'app.css');
  let injected = 0;

  for (const page of pages) {
    let html = await readFile(page, 'utf8');
    if (html.includes(MARKER)) continue; // idempotente: build repetido não duplica

    const css = `<link rel="stylesheet" id="${MARKER}-css" href="${relFromPage(page, cssFile)}">`;
    const js = `<script id="${MARKER}-js" src="${relFromPage(page, jsFile)}" defer></script>`;

    html = html.includes('</head>')
      ? html.replace('</head>', `${css}\n</head>`)
      : `${css}\n${html}`;
    html = html.includes('</body>')
      ? html.replace('</body>', `${js}\n</body>`)
      : `${html}\n${js}`;

    await writeFile(page, html);
    injected++;
  }

  console.log(`bundle: ${(bundleBytes / 1024).toFixed(1)} kB`);
  console.log(`páginas com assets injetados: ${injected}/${pages.length}`);
  console.log(`output: ${relative(process.cwd(), OUT_DIR) || '.'}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
