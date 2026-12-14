/**
 * Conteúdo da primeira dobra da home: copy, cenas da vitrine e de onde sai cada
 * mídia. Fonte única para `tools/gerar-hero.mjs` (que gera os arquivos em
 * public/assets/hero/) e para `tools/build.mjs` (que monta o HTML).
 *
 * Ordem, títulos e pareamento máquina/peças são os aprovados na prévia
 * `debony-previa-com-video.html`. Siglas em maiúsculas, o resto em padrão de frase.
 *
 * `fonte` diz de onde a mídia sai:
 * - `previa:<chave>` — imagem embutida na prévia (extraída sem executar o JS dela);
 * - `uploads:<caminho>` — original do mirror, mais nítido, usado só quando a
 *   correspondência com a imagem da prévia foi conferida lado a lado.
 */

export const PASTA = 'assets/hero';

export const COPY = {
  titulo: 'Usinagem de precisão para peças sob desenho',
  descricao:
    'Fabricamos componentes conforme as especificações do seu projeto, com controle dimensional e rastreabilidade.',
  ctaPrincipal: 'Solicitar orçamento',
  // Mesmo destino do botão "Entre em contato" do cabeçalho: a página do formulário,
  // onde o envio vira lead com UTMs (src/attribution.ts + /api/contact).
  ctaPrincipalDestino: 'contato/index.html',
};

/** Fundo do hero: foto da fábrica (DEBONY-006 na prévia) e o clipe de vídeo. */
export const FUNDO = {
  foto: { fonte: 'previa:factory', desktop: [1280, 1800], mobile: { largura: 720, altura: 1200 } },
  // celular: recorte central em retrato do mesmo vídeo, para telas até 780px.
  video: { fonte: 'previa:video', arquivo: 'fabrica.mp4', celular: { arquivo: 'fabrica-celular.mp4', largura: 360, altura: 720 } },
};

/**
 * Cenas da vitrine. `fotos` = cena fotográfica (1 foto ou tríptico);
 * `maquina` + `pecas` = equipamento e peças recortados, com movimentos diferentes.
 */
export const CENAS = [
  {
    titulo: 'Peças usinadas sob desenho',
    rotulo: 'Peças sob desenho',
    fotos: [
      { arquivo: 'cena-01-a.webp', fonte: 'previa:cena-01-foto-1', alt: 'Conexão metálica usinada' },
      { arquivo: 'cena-01-b.webp', fonte: 'previa:cena-01-foto-2', alt: 'Peça sextavada com rosca' },
      { arquivo: 'cena-01-c.webp', fonte: 'previa:cena-01-foto-3', alt: 'Anel metálico usinado' },
    ],
  },
  {
    titulo: 'Centro de usinagem e torno CNC',
    rotulo: 'Centro de usinagem',
    // Composições feitas para a prévia (duas máquinas; barras + peças): sem original único.
    maquina: { arquivo: 'cena-02-maquina.webp', fonte: 'previa:cena-02-machine' },
    pecas: { arquivo: 'cena-02-pecas.webp', fonte: 'previa:cena-02-parts' },
  },
  {
    titulo: 'Torno automático multifuso',
    rotulo: 'Torno multifuso',
    maquina: { arquivo: 'cena-03-maquina.webp', fonte: 'uploads:2024/06/Torno-Multifuso.webp', max: 640 },
    pecas: { arquivo: 'cena-03-pecas.webp', fonte: 'uploads:2024/06/Torno-Multifuso-pecas-1.webp', max: 560 },
  },
  {
    titulo: 'TB TNG',
    rotulo: 'TB TNG',
    maquina: { arquivo: 'cena-04-maquina.webp', fonte: 'uploads:2024/06/Webp.net-resizeimage-3.webp', max: 640 },
    pecas: { arquivo: 'cena-04-pecas.webp', fonte: 'uploads:2024/06/Webp.net-resizeimage-4.webp', max: 560 },
  },
  {
    titulo: 'Torno automático de cabeçote móvel',
    rotulo: 'Torno de cabeçote móvel',
    maquina: { arquivo: 'cena-05-maquina.webp', fonte: 'uploads:2024/06/Webp.net-resizeimage-1.webp', max: 720 },
    // Na prévia as peças foram giradas em relação ao original: fica a versão aprovada.
    pecas: { arquivo: 'cena-05-pecas.webp', fonte: 'previa:cena-05-parts' },
  },
  {
    titulo: 'Conformação a frio',
    rotulo: 'Conformação a frio',
    maquina: { arquivo: 'cena-06-maquina.webp', fonte: 'uploads:2024/06/MAQUINA-DE-CONFORMAR-2.webp', max: 720 },
    // Arranjo das peças diferente do original do mirror: fica a versão aprovada.
    pecas: { arquivo: 'cena-06-pecas.webp', fonte: 'previa:cena-06-parts' },
  },
  {
    titulo: 'Corte e solda a laser',
    rotulo: 'Corte e solda a laser',
    fotos: [{ arquivo: 'cena-07.webp', fonte: 'uploads:2024/07/Crt-e-sld-laaser.webp', max: 1300, alt: 'Máquina de corte e solda a laser' }],
  },
  {
    titulo: 'Torno automático CNC',
    rotulo: 'Torno CNC',
    // Foto do torno no chão de fábrica: o mirror só tem a versão recortada, sem o fundo.
    fotos: [{ arquivo: 'cena-08.webp', fonte: 'previa:cena-08-foto-1', alt: 'Torno automático CNC no chão de fábrica' }],
  },
];
