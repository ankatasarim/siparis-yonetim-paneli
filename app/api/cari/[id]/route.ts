import { api, body } from '@/lib/api';
import { accounts } from '@/lib/services';

export const PUT = api(async (req, { id }) => accounts.update(id, await body(req)));
export const DELETE = api((_req, { id }) => accounts.remove(id));
