import { redirect } from '@sveltejs/kit';
import type { PageLoad } from './$types';

export const load: PageLoad = ({ params }) => {
  if (params.view === 'scan') redirect(307, '/memory');
  if (params.view === 'digital') redirect(307, '/cw');
  if (['aprs', 'sstv', 'measurements'].includes(params.view)) redirect(307, '/dashboard');
};
