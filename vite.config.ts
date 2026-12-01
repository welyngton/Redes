import { defineConfig } from 'vitest/config';

/**
 * Configuração do Vite.
 *
 * `base: './'` gera caminhos relativos no build, o que permite publicar o site
 * no GitHub Pages em qualquer subcaminho (ex.: https://usuario.github.io/Redes/)
 * sem precisar ajustar nada.
 */
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
