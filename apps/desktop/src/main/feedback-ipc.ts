/**
 * 反馈的 IPC 处理器（REL-04）。
 */

import { app } from 'electron';

import { handleIpc } from './ipc';
import { submitFeedback } from './feedback-service';

/** 反馈处理器。 */
export const feedbackHandlers = {
  'feedback.submit': (raw: unknown) =>
    handleIpc('feedback.submit', raw, async (input) =>
      submitFeedback(app.getPath('userData'), input),
    ),
};
