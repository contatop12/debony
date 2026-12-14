/**
 * Gera as mídias da primeira dobra da home em public/assets/hero/ e as
 * dimensões em tools/hero-midia.json (lidas pelo build para width/height).
 *
 * Fontes (ver tools/hero-cenas.mjs):
 * - a prévia aprovada, `debony-previa-com-video.html`, que traz imagens e vídeo
 *   em data URI. As mídias saem por regex e JSON.parse sobre o texto do arquivo:
 *   nada do JavaScript da prévia é executado;
 * - originais do mirror (site/wp-content/uploads), quando mais nítidos.
 *
 * Os arquivos gerados são versionados, como as logos de `npm run logo`: o deploy
 * não depende do sharp nem do ffmpeg no CI. Rode de novo só para mudar a mídia.
 *
 * Uso: node tools/gerar-hero.mjs --previa <caminho/debony-previa-com-video.html>
 * O vídeo precisa do ffmpeg no PATH; sem ele, o passo é pulado com aviso.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

import { CENAS, FUNDO, PASTA } from './hero-cenas.mjs';

const args = process.argv.slice(2);
const previaArg = args[args.indexOf('--previa') + 1];
if (!args.includes('--previa') || !previaArg) {
  console.error('Uso: node tools/gerar-hero.mjs --previa <debony-previa-com-video.html>');
  process.exit(1);
}

const SAIDA = join('public', ...PASTA.split('/'));
const UPLOADS = join('site', 'wp-content', 'uploads');

/**
 * Tratamento do fundo, igual na foto e no vídeo para a troca entre os dois não
 * aparecer: desfoque leve (profundidade sem apagar o chão de fábrica) e
 * saturação 0,75, como na prévia. Fica gravado no arquivo, e não em `filter` no
 * CSS, para o navegador não recalcular desfoque a cada quadro do vídeo.
 * Sigma em pixels do vídeo (1200 px de largura); a foto escala proporcionalmente.
 */
const DESFOQUE_VIDEO = 1.5;
const SATURACAO = 0.75;

// ---------------------------------------------------------------------------
// Extração da prévia

function extrairPrevia(html) {
  const uri = /data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)/;
  const decodificar = (texto, onde) => {
    const m = uri.exec(texto ?? '');
    if (!m) throw new Error(`prévia: mídia não encontrada em ${onde}`);
    return Buffer.from(m[2], 'base64');
  };
  const midias = new Map();

  midias.set('factory', decodificar(/\.factory\{[^}]*?url\("([^"]+)"\)/.exec(html)?.[1], '.factory'));
  midias.set('video', decodificar(/factoryVideo\.src = '([^']+)'/.exec(html)?.[1], 'factoryVideo.src'));

  // O array de cenas é um literal JSON: lido como dado, sem avaliar código.
  const json = /const slides = (\[.*?\]);\n/s.exec(html)?.[1];
  if (!json) throw new Error('prévia: array de cenas não encontrado');
  JSON.parse(json).forEach((cena, i) => {
    const n = String(i + 1).padStart(2, '0');
    if (cena.machine) midias.set(`cena-${n}-machine`, decodificar(cena.machine, `cena ${n}`));
    if (cena.parts) midias.set(`cena-${n}-parts`, decodificar(cena.parts, `cena ${n}`));
    (cena.photos ?? []).forEach((f, j) => midias.set(`cena-${n}-foto-${j + 1}`, decodificar(f, `cena ${n}`)));
  });
  return midias;
}

// ---------------------------------------------------------------------------
// Imagens

/** Caixa do que é visível (alfa > 40): os recortes do mirror têm margem transparente. */
async function semMargem(entrada) {
  const { data, info } = await sharp(entrada).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let [x0, y0, x1, y1] = [info.width, info.height, -1, -1];
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      if (data[(y * info.width + x) * 4 + 3] > 40) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return sharp(entrada).extract({ left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 });
}

async function gerarImagem({ arquivo, fonte, max }, previa, dimensoes) {
  const [tipo, chave] = fonte.split(/:(.*)/s);
  const destino = join(SAIDA, arquivo);
  let saida;

  if (tipo === 'previa') {
    // Já é WebP otimizado: grava os bytes como vieram, sem recompressão.
    saida = previa.get(chave);
    if (!saida) throw new Error(`prévia: ${chave} não encontrado`);
  } else {
    const original = await readFile(join(UPLOADS, ...chave.split('/')));
    const meta = await sharp(original).metadata();
    const base = meta.hasAlpha ? await semMargem(original) : sharp(original);
    saida = await base
      .resize(max, max, { fit: 'inside', withoutEnlargement: true })
      .webp(meta.hasAlpha ? { quality: 82, alphaQuality: 90, effort: 6 } : { quality: 78, effort: 6 })
      .toBuffer();
  }

  await writeFile(destino, saida);
  const m = await sharp(saida).metadata();
  dimensoes[arquivo] = { largura: m.width, altura: m.height, bytes: saida.length };
}

async function gerarFundo(previa, dimensoes) {
  const foto = previa.get('factory');
  const { width } = await sharp(foto).metadata();
  const tratada = await sharp(foto)
    .blur((DESFOQUE_VIDEO * width) / 1200)
    .modulate({ saturation: SATURACAO })
    .toBuffer();

  for (const largura of FUNDO.foto.desktop) {
    const arquivo = `fabrica-${largura}.webp`;
    const buf = await sharp(tratada).resize({ width: largura }).webp({ quality: 72, effort: 6 }).toBuffer();
    await writeFile(join(SAIDA, arquivo), buf);
    const m = await sharp(buf).metadata();
    dimensoes[arquivo] = { largura: m.width, altura: m.height, bytes: buf.length };
  }

  // Celular: faixa vertical do centro (corredor azul), em vez da foto inteira
  // reduzida — o hero empilhado é alto e estreito.
  const { largura, altura } = FUNDO.foto.mobile;
  const meta = await sharp(tratada).metadata();
  const corte = Math.round((meta.height * largura) / altura);
  const buf = await sharp(tratada)
    .extract({ left: Math.round((meta.width - corte) / 2), top: 0, width: corte, height: meta.height })
    .resize(largura, altura)
    .webp({ quality: 70, effort: 6 })
    .toBuffer();
  await writeFile(join(SAIDA, 'fabrica-mobile.webp'), buf);
  dimensoes['fabrica-mobile.webp'] = { largura, altura, bytes: buf.length };
}

// ---------------------------------------------------------------------------
// Vídeo

/**
 * O clipe da prévia (6,08 s, 146 quadros a 24 fps) tem três tomadas abertas da
 * fábrica, com cortes secos nos quadros 44 e 100, e uma logo do institucional
 * que entra no canto inferior esquerdo. O tratamento:
 * - corta 52 px da base, onde a logo aparece;
 * - troca os dois cortes secos por fusões curtas;
 * - fecha o loop sem salto: começa no quadro 8 e termina fundindo de volta nos
 *   quadros 0–7, então o último quadro emenda no primeiro;
 * - grava desfoque e saturação (ver DESFOQUE_VIDEO);
 * - H.264 sem áudio, com fast start (moov antes dos dados).
 */
const QUADROS = 146;
const CORTES = [44, 100];
const FUSAO = 8; // quadros (1/3 s)
const FPS = 24;

async function gerarVideo(previa, dimensoes) {
  if (spawnSync('ffmpeg', ['-version']).status !== 0) {
    console.warn('ffmpeg não encontrado no PATH: vídeo mantido como está em public/.');
    return;
  }

  const tmp = mkdtempSync(join(tmpdir(), 'debony-hero-'));
  try {
    const entrada = join(tmp, 'previa.mp4');
    const saida = join(SAIDA, FUNDO.video.arquivo);
    const cel = FUNDO.video.celular;
    const saidaCelular = join(SAIDA, cel.arquivo);
    await writeFile(entrada, previa.get('video'));

    const probe = spawnSync(
      'ffprobe',
      ['-v', 'error', '-count_frames', '-select_streams', 'v', '-show_entries', 'stream=width,height,nb_read_frames', '-of', 'csv=p=0', entrada],
      { encoding: 'utf8' },
    );
    const [largura, altura, quadros] = probe.stdout.trim().split(',').map(Number);
    if (quadros !== QUADROS || largura !== 1200 || altura !== 580) {
      throw new Error(`vídeo da prévia mudou (${largura}x${altura}, ${quadros} quadros): revise CORTES e o recorte`);
    }

    const s = (q) => (q / FPS).toFixed(6);
    const [c1, c2] = CORTES;
    // Cada fusão sobrepõe FUSAO quadros: começa FUSAO quadros antes do fim do que
    // já foi montado. Total: QUADROS - FUSAO (o trecho 0–7 é reaproveitado no fim).
    const lenA = c1 - FUSAO;
    const lenAB = lenA - FUSAO + (c2 - c1);
    const lenABC = lenAB - FUSAO + (QUADROS - c2);
    const grafo = [
      `[0:v]crop=1200:528:0:0,gblur=sigma=${DESFOQUE_VIDEO},eq=saturation=${SATURACAO},fps=${FPS},settb=AVTB,split=4[s1][s2][s3][s4]`,
      `[s1]trim=start_frame=${FUSAO}:end_frame=${c1},setpts=PTS-STARTPTS[a]`,
      `[s2]trim=start_frame=${c1}:end_frame=${c2},setpts=PTS-STARTPTS[b]`,
      `[s3]trim=start_frame=${c2}:end_frame=${QUADROS},setpts=PTS-STARTPTS[c]`,
      `[s4]trim=start_frame=0:end_frame=${FUSAO},setpts=PTS-STARTPTS[h]`,
      `[a][b]xfade=transition=fade:duration=${s(FUSAO)}:offset=${s(lenA - FUSAO)}[ab]`,
      `[ab][c]xfade=transition=fade:duration=${s(FUSAO)}:offset=${s(lenAB - FUSAO)}[abc]`,
      `[abc][h]xfade=transition=fade:duration=${s(FUSAO)}:offset=${s(lenABC - FUSAO)},format=yuv420p,split=2[v][vc]`,
      // Celular: faixa central do quadro (528 de altura, na proporção do recorte),
      // ampliada para o tamanho final. Mesmo tratamento e mesmo loop do vídeo largo.
      `[vc]crop=${Math.round((528 * cel.largura) / cel.altura)}:528:(iw-ow)/2:0,scale=${cel.largura}:${cel.altura}:flags=lanczos,format=yuv420p[cel]`,
    ].join(';');

    const ff = spawnSync(
      'ffmpeg',
      [
        '-v', 'error', '-y', '-i', entrada,
        '-filter_complex', grafo, '-map', '[v]', '-an',
        '-c:v', 'libx264', '-preset', 'veryslow', '-crf', '24', '-profile:v', 'high', '-level', '4.0',
        '-r', String(FPS), '-movflags', '+faststart', saida,
        '-map', '[cel]', '-an',
        '-c:v', 'libx264', '-preset', 'veryslow', '-crf', '24', '-profile:v', 'high', '-level', '4.0',
        '-r', String(FPS), '-movflags', '+faststart', saidaCelular,
      ],
      { encoding: 'utf8' },
    );
    if (ff.status !== 0) throw new Error(`ffmpeg falhou:\n${ff.stderr}`);

    const buf = await readFile(saida);
    dimensoes[FUNDO.video.arquivo] = { largura: 1200, altura: 528, bytes: buf.length };
    dimensoes[cel.arquivo] = { largura: cel.largura, altura: cel.altura, bytes: (await readFile(saidaCelular)).length };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------

async function main() {
  const previa = extrairPrevia(await readFile(previaArg, 'utf8'));
  await mkdir(SAIDA, { recursive: true });

  const dimensoes = {};
  await gerarFundo(previa, dimensoes);
  for (const cena of CENAS) {
    for (const midia of [...(cena.fotos ?? []), cena.maquina, cena.pecas].filter(Boolean)) {
      await gerarImagem(midia, previa, dimensoes);
    }
  }
  await gerarVideo(previa, dimensoes);

  // Mantém o vídeo anterior registrado se o ffmpeg não estava disponível.
  let anterior = {};
  try {
    anterior = JSON.parse(await readFile(join('tools', 'hero-midia.json'), 'utf8'));
  } catch {}
  const todas = { ...anterior, ...dimensoes };
  const ordenadas = Object.fromEntries(Object.keys(todas).sort().map((k) => [k, todas[k]]));
  await writeFile(join('tools', 'hero-midia.json'), JSON.stringify(ordenadas, null, 2) + '\n');

  for (const [arquivo, d] of Object.entries(ordenadas)) {
    console.log(`${arquivo.padEnd(24)} ${String(d.largura).padStart(4)}x${String(d.altura).padEnd(5)} ${(d.bytes / 1024).toFixed(0).padStart(5)} kB`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
