import { ref } from 'vue';
const opened = ref(false),
  intent = ref<'account' | 'checkin'>('account');
export function useAiAccountUi() {
  return {
    opened,
    intent,
    open: (value: 'account' | 'checkin' = 'account') => {
      intent.value = value;
      opened.value = true;
    },
    close: () => {
      opened.value = false;
    },
  };
}
