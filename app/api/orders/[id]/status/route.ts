import { api, body } from '@/lib/api';
import { orders } from '@/lib/services';

export const POST = api(async (req, { id }) => {
  const b = await body(req);
  // Durum menüsü tüm durumları bilerek sunar; seçilen hedefe doğrudan geçişe izin ver.
  return orders.setStatus(id, b.status, { note: b.note, force: true });
});
