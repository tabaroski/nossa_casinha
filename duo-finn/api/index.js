// Entrada da Vercel: todas as rotas /api/* chegam aqui (veja vercel.json)
import { createHandler } from '../src/server/app.js';

const handle = createHandler({ env: process.env });

export default {
  fetch(request) {
    return handle(request);
  },
};
