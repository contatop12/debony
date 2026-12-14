import { $$ } from './dom';

/**
 * Primeira dobra da home (markup gerado por heroHtml() em tools/build.mjs).
 *
 * Vitrine de processos: avança a cada 6,2 s, com barra de progresso, contador,
 * setas, pausa e seleção direta. A rotação para enquanto o visitante interage
 * (mouse em cima, foco de teclado, toque), com o hero fora da tela ou a aba
 * oculta, e retoma de onde parou. A pausa pelo botão só é desfeita pelo botão.
 * Com "reduzir movimento" a vitrine começa parada e as transições ficam simples.
 *
 * Vídeo de fundo: depois do load, com o hero visível, sem "reduzir movimento" e
 * sem economia de dados. No computador o arquivo largo; até 780px um recorte em
 * retrato, mais leve. Até ele tocar — ou se nunca tocar — fica a foto.
 */

const DURACAO_MS = 6200;
const SAIDA_MS = 250;
const ENTRADA_MS = 800;
/** Teto para esperar a próxima cena carregar antes de trocar mesmo assim. */
const ESPERA_CARGA_MS = 2500;
const GESTO_MIN_PX = 45;

const reduzirMovimento = matchMedia('(prefers-reduced-motion: reduce)');

interface Visibilidade {
  /** Hero na tela e aba visível. */
  visivel(): boolean;
  aoMudar(fn: () => void): void;
}

export function initHero(): void {
  const hero = document.querySelector<HTMLElement>('[data-debony="hero"]');
  if (!hero) return;
  const visibilidade = observarVisibilidade(hero);
  initVitrine(hero, visibilidade);
  initVideoDeFundo(hero, visibilidade);
}

function observarVisibilidade(hero: HTMLElement): Visibilidade {
  let naTela = true; // o hero abre a página
  const ouvintes: Array<() => void> = [];
  const avisar = () => ouvintes.forEach((fn) => fn());
  if ('IntersectionObserver' in window) {
    new IntersectionObserver((entradas) => {
      naTela = entradas[entradas.length - 1]!.isIntersecting;
      avisar();
    }).observe(hero);
  }
  document.addEventListener('visibilitychange', avisar);
  return { visivel: () => naTela && !document.hidden, aoMudar: (fn) => ouvintes.push(fn) };
}

const doisDigitos = (n: number) => String(n).padStart(2, '0');

// ---------------------------------------------------------------------------
// Vitrine

function initVitrine(hero: HTMLElement, visibilidade: Visibilidade): void {
  const vitrine = hero.querySelector<HTMLElement>('.debony-vitrine');
  const palco = vitrine?.querySelector<HTMLElement>('.debony-vitrine__palco');
  const titulo = vitrine?.querySelector<HTMLElement>('.debony-vitrine__titulo');
  const contador = vitrine?.querySelector<HTMLElement>('.debony-vitrine__contador');
  const barra = vitrine?.querySelector<HTMLElement>('.debony-vitrine__progresso span');
  const faixa = vitrine?.querySelector<HTMLElement>('.debony-vitrine__opcoes');
  const botaoPausa = vitrine?.querySelector<HTMLButtonElement>('[data-acao="pausar"]');
  if (!vitrine || !palco || !titulo || !contador || !barra || !faixa || !botaoPausa) return;

  const cenas = $$<HTMLElement>('.debony-cena', palco);
  const opcoes = $$<HTMLButtonElement>('.debony-vitrine__opcao', faixa);
  const total = cenas.length;
  if (total < 2) return;

  let atual = 0;
  /** Estado do botão de pausa: a rotação está ligada. */
  let ligada = !reduzirMovimento.matches;
  let pausadaPeloBotao = false;
  // Pausas temporárias.
  let mouseDentro = false;
  let tecladoDentro = false;
  let tocando = false;

  // Relógio: guarda o tempo restante para retomar de onde parou.
  let timer = 0;
  let inicio = 0;
  let restante = DURACAO_MS;
  let progresso: Animation | null = null;
  let troca = 0;

  const deveRodar = () => ligada && !mouseDentro && !tecladoDentro && !tocando && visibilidade.visivel();

  function atualizarRelogio(): void {
    if (deveRodar()) {
      if (!timer) {
        inicio = performance.now();
        timer = window.setTimeout(() => {
          timer = 0;
          void ir(atual + 1, 1);
        }, restante);
        progresso?.play();
      }
    } else if (timer) {
      clearTimeout(timer);
      timer = 0;
      restante = Math.max(0, restante - (performance.now() - inicio));
      progresso?.pause();
    }
  }

  function reiniciarRelogio(): void {
    clearTimeout(timer);
    timer = 0;
    restante = DURACAO_MS;
    progresso?.cancel();
    progresso = barra!.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], {
      duration: DURACAO_MS,
      fill: 'forwards',
    });
    progresso.pause();
    atualizarRelogio();
  }

  function atualizarBotao(): void {
    botaoPausa!.dataset['estado'] = ligada ? 'tocando' : 'pausado';
    botaoPausa!.setAttribute('aria-label', ligada ? 'Pausar vitrine' : 'Reproduzir vitrine');
    // Durante a rotação automática o título não é anunciado a cada troca.
    titulo!.setAttribute('aria-live', ligada ? 'off' : 'polite');
  }

  // Carregamento: as cenas 2–8 vêm em <template>; clonar dispara o download.
  const cargas = new Map<number, Promise<void>>();
  function carregar(indice: number): Promise<void> {
    let carga = cargas.get(indice);
    if (!carga) {
      const cena = cenas[indice]!;
      const modelo = cena.querySelector('template');
      if (modelo) {
        cena.append(modelo.content.cloneNode(true));
        modelo.remove();
      }
      const prontas = Promise.all($$<HTMLImageElement>('img', cena).map((img) => img.decode().catch(() => undefined)));
      carga = Promise.race([prontas.then(() => undefined), new Promise<void>((r) => setTimeout(r, ESPERA_CARGA_MS))]);
      cargas.set(indice, carga);
    }
    return carga;
  }

  async function ir(indice: number, direcao: 1 | -1): Promise<void> {
    const destino = (indice + total) % total;
    if (destino === atual) return;
    const minhaTroca = ++troca;
    // A próxima cena precisa estar pronta antes de entrar.
    await carregar(destino);
    if (minhaTroca !== troca) return; // outra troca foi pedida nesse meio-tempo
    mostrar(destino, direcao);
    reiniciarRelogio();
    void carregar((destino + direcao + total) % total);
  }

  function mostrar(destino: number, direcao: 1 | -1): void {
    const anterior = cenas[atual]!;
    const proxima = cenas[destino]!;

    anterior.classList.remove('is-ativa', 'is-entrando');
    anterior.classList.add('is-saindo');
    window.setTimeout(() => {
      if (anterior.classList.contains('is-ativa')) return;
      anterior.hidden = true;
      anterior.classList.remove('is-saindo');
    }, SAIDA_MS);

    proxima.classList.remove('is-saindo');
    proxima.style.setProperty('--direcao', `${direcao * 24}px`);
    proxima.style.setProperty('--pecas', `${direcao * 60}px`);
    proxima.hidden = false;
    proxima.classList.add('is-ativa', 'is-entrando');
    window.setTimeout(() => proxima.classList.remove('is-entrando'), ENTRADA_MS);

    // Reinicia a faixa de luz que atravessa o palco a cada cena.
    palco!.classList.remove('is-varrendo');
    void palco!.offsetWidth;
    palco!.classList.add('is-varrendo');

    atual = destino;
    titulo!.textContent = proxima.dataset['titulo'] ?? '';
    contador!.textContent = `${doisDigitos(destino + 1)} / ${doisDigitos(total)}`;
    opcoes.forEach((botao, i) => botao.setAttribute('aria-current', String(i === destino)));
    centralizarOpcao(opcoes[destino]);
  }

  /** Mantém o item ativo visível na faixa, rolando só a faixa (nunca a página). */
  function centralizarOpcao(botao: HTMLElement | undefined): void {
    if (!botao) return;
    const esquerda = botao.offsetLeft - (faixa!.clientWidth - botao.offsetWidth) / 2;
    faixa!.scrollTo({ left: Math.max(0, esquerda), behavior: reduzirMovimento.matches ? 'auto' : 'smooth' });
  }

  // Controles
  botaoPausa.addEventListener('click', () => {
    ligada = !ligada;
    pausadaPeloBotao = !ligada;
    atualizarBotao();
    atualizarRelogio();
  });
  vitrine.querySelector('[data-acao="anterior"]')?.addEventListener('click', () => void ir(atual - 1, -1));
  vitrine.querySelector('[data-acao="proximo"]')?.addEventListener('click', () => void ir(atual + 1, 1));
  opcoes.forEach((botao, i) => botao.addEventListener('click', () => void ir(i, i > atual ? 1 : -1)));

  vitrine.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    void (e.key === 'ArrowRight' ? ir(atual + 1, 1) : ir(atual - 1, -1));
  });

  // Gesto de deslizar no palco (o toque vertical continua rolando a página).
  let toqueX = 0;
  let toqueY = 0;
  palco.addEventListener(
    'touchstart',
    (e) => {
      toqueX = e.changedTouches[0]!.clientX;
      toqueY = e.changedTouches[0]!.clientY;
    },
    { passive: true },
  );
  palco.addEventListener(
    'touchend',
    (e) => {
      const dx = e.changedTouches[0]!.clientX - toqueX;
      const dy = e.changedTouches[0]!.clientY - toqueY;
      if (Math.abs(dx) > GESTO_MIN_PX && Math.abs(dx) > Math.abs(dy) * 1.2) void (dx < 0 ? ir(atual + 1, 1) : ir(atual - 1, -1));
    },
    { passive: true },
  );

  // Pausas enquanto o visitante interage.
  vitrine.addEventListener('pointerenter', (e) => {
    if (e.pointerType !== 'mouse') return;
    mouseDentro = true;
    atualizarRelogio();
  });
  vitrine.addEventListener('pointerleave', (e) => {
    if (e.pointerType !== 'mouse') return;
    mouseDentro = false;
    atualizarRelogio();
  });
  // Só foco de teclado: o clique do mouse num botão também deixa o foco nele, e
  // a rotação ficaria parada depois que o mouse saísse. O foco na própria vitrine
  // (vindo do link "Explorar") também não conta como interação.
  vitrine.addEventListener('focusin', (e) => {
    const alvo = e.target as Element;
    tecladoDentro = alvo !== vitrine && alvo.matches(':focus-visible');
    atualizarRelogio();
  });
  vitrine.addEventListener('focusout', (e) => {
    if (vitrine.contains(e.relatedTarget as Node | null)) return;
    tecladoDentro = false;
    atualizarRelogio();
  });
  vitrine.addEventListener(
    'touchstart',
    () => {
      tocando = true;
      atualizarRelogio();
    },
    { passive: true },
  );
  const fimDoToque = () => {
    tocando = false;
    atualizarRelogio();
  };
  vitrine.addEventListener('touchend', fimDoToque, { passive: true });
  vitrine.addEventListener('touchcancel', fimDoToque, { passive: true });

  visibilidade.aoMudar(atualizarRelogio);
  reduzirMovimento.addEventListener('change', () => {
    ligada = !reduzirMovimento.matches && !pausadaPeloBotao;
    atualizarBotao();
    atualizarRelogio();
  });

  // Paralaxe leve de máquina e peças sob o mouse.
  palco.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || reduzirMovimento.matches) return;
    const r = palco.getBoundingClientRect();
    palco.style.setProperty('--x', ((e.clientX - r.left) / r.width - 0.5).toFixed(3));
    palco.style.setProperty('--y', ((e.clientY - r.top) / r.height - 0.5).toFixed(3));
  });
  palco.addEventListener('pointerleave', () => {
    palco.style.setProperty('--x', '0');
    palco.style.setProperty('--y', '0');
  });

  atualizarBotao();
  reiniciarRelogio();
  // A segunda cena carrega depois da página, sem disputar banda com a primeira dobra.
  depoisDoLoad(() => void carregar(1));
}

// ---------------------------------------------------------------------------
// Vídeo de fundo

interface Conexao extends EventTarget {
  saveData?: boolean;
  effectiveType?: string;
}

function initVideoDeFundo(hero: HTMLElement, visibilidade: Visibilidade): void {
  const video = hero.querySelector<HTMLVideoElement>('.debony-hero__video');
  const botao = hero.querySelector<HTMLButtonElement>('.debony-hero__controle-video');
  const fonteLarga = video?.dataset['src'];
  const fonteCelular = video?.dataset['srcCelular'];
  if (!video || !botao || !fonteLarga) return;

  // Mesmo corte do CSS: até 780px o hero empilha e usa o recorte em retrato
  // do vídeo, mais leve e do formato da tela.
  const celular = matchMedia('(max-width: 780px)');
  const fonte = () => (celular.matches && fonteCelular ? fonteCelular : fonteLarga);
  const conexao = (navigator as Navigator & { connection?: Conexao }).connection;
  let liberado = false;
  let falhou = false;
  let pausadoPeloBotao = false;
  let tocou = false;

  const permitido = () =>
    !reduzirMovimento.matches &&
    !falhou &&
    !conexao?.saveData &&
    !/(^|-)2g$/.test(conexao?.effectiveType ?? '');

  function atualizarBotao(): void {
    botao!.hidden = !tocou || !permitido();
    botao!.dataset['estado'] = pausadoPeloBotao ? 'pausado' : 'tocando';
    botao!.setAttribute('aria-label', pausadoPeloBotao ? 'Reproduzir vídeo de fundo' : 'Pausar vídeo de fundo');
  }

  function desistir(): void {
    falhou = true;
    video!.pause();
    video!.classList.remove('is-tocando');
    atualizarBotao();
  }

  function atualizar(): void {
    if (!permitido()) {
      video!.pause();
      video!.classList.remove('is-tocando');
      atualizarBotao();
      return;
    }
    if (!liberado) return;
    const desejada = fonte();
    if (video!.getAttribute('src') !== desejada) {
      if (!visibilidade.visivel()) return; // a URL só entra com o hero à vista
      // Troca de formato (tablet girado): volta à foto até o outro vídeo tocar.
      tocou = false;
      video!.classList.remove('is-tocando');
      video!.src = desejada;
    }
    if (pausadoPeloBotao || !visibilidade.visivel()) {
      video!.pause();
    } else {
      video!.play().catch((erro: DOMException) => {
        // AbortError = um pause() chegou antes; não é falha. Autoplay bloqueado ou
        // formato sem suporte: fica a foto.
        if (erro.name !== 'AbortError') desistir();
      });
    }
    atualizarBotao();
  }

  video.addEventListener('playing', () => {
    tocou = true;
    video.classList.add('is-tocando');
    atualizarBotao();
  });
  video.addEventListener('error', desistir);

  botao.addEventListener('click', () => {
    pausadoPeloBotao = !pausadoPeloBotao;
    atualizar();
  });

  visibilidade.aoMudar(atualizar);
  celular.addEventListener('change', atualizar);
  reduzirMovimento.addEventListener('change', atualizar);
  conexao?.addEventListener?.('change', atualizar);

  depoisDoLoad(() => {
    liberado = true;
    atualizar();
  });
}

/** Depois do load e de um momento ocioso: o conteúdo prioritário já foi pintado. */
function depoisDoLoad(fn: () => void): void {
  const ocioso = () =>
    'requestIdleCallback' in window ? window.requestIdleCallback(() => fn(), { timeout: 2000 }) : setTimeout(fn, 200);
  if (document.readyState === 'complete') ocioso();
  else addEventListener('load', ocioso, { once: true });
}
