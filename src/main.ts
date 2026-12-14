import { captureAttribution } from './attribution';
import { initContactForms } from './contact-form';
import { onReady } from './dom';
import { initHeaderContrast } from './header-contrast';
import { initHero } from './hero';
import { initLightbox } from './lightbox';
import { initSmoothAnchors } from './smooth-anchors';
import { initWhatsApp } from './whatsapp';

// Antes do DOM: só depende da URL, e precisa ter rodado quando o visitante navegar.
captureAttribution();
initHeaderContrast();

onReady(() => {
  initHero();
  initContactForms();
  initLightbox();
  initSmoothAnchors();
  initWhatsApp();
});
