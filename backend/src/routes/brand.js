import express from 'express';
import { getBrand, saveBrand } from '../lib/brand.js';
export const mount = '/api';
export default () => express.Router()
  .get('/brand', (_q, res) => res.json(getBrand()))
  .put('/brand', express.json(), (q, res) => res.json(saveBrand(q.body || {})));
