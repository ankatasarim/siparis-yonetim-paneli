import { api, body } from '@/lib/api';
import { products } from '@/lib/services';

export const PUT = api(async (req) => {
  const input = await body<{ product_ids?: unknown }>(req);
  return products.reorder(input.product_ids);
});