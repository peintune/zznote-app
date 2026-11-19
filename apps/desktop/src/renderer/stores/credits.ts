import type { CreditsStatus } from '@zznote/shared';
import { ref, watch } from 'vue';
import { useAccountStore } from './account';
import { errorText, unwrap } from '../lib/ipc';
const account = useAccountStore();
const data = ref<CreditsStatus | null>(null),
  error = ref(''),
  busy = ref(false),
  notice = ref(0);
let generation = 0;
watch(
  [() => account.status.value.signedIn, () => account.status.value.email],
  () => {
    generation++;
    data.value = null;
    error.value = '';
    busy.value = false;
    notice.value = 0;
  },
  { flush: 'sync' },
);
async function sync(claim = false) {
  if (busy.value || !account.status.value.signedIn) return false;
  const g = generation;
  busy.value = true;
  error.value = '';
  notice.value = 0;
  try {
    const value = await unwrap(
      claim ? window.zz.account.checkIn({}) : window.zz.account.credits({}),
    );
    if (g !== generation) return false;
    data.value = value;
    notice.value = value.awardedPoints;
    return true;
  } catch (caught) {
    if (g === generation) error.value = errorText(caught);
    return false;
  } finally {
    if (g === generation) busy.value = false;
  }
}
export function useCreditsStore() {
  return { data, error, busy, notice, refresh: () => sync(), checkIn: () => sync(true) };
}
