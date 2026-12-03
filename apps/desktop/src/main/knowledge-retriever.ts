import { scoreWithSystemOne } from '@zznote/ai';
import {
  segmentTerms,
  ZH_STOPWORDS,
  EN_STOPWORDS,
  type VaultIndexer,
  type SearchScope,
} from '@zznote/index';
import { DeepRetriever } from '@zznote/retrieval';
import { generateText, systemOneTarget } from './ai-service';
import type { AskSession } from './ask-session';
import { createAiJudge } from './retrieval/ai-judge';
import { SYSTEMONE_THRESHOLD, createSystemOneJudge } from './retrieval/systemone-judge';

const segmenter = { segment: segmentTerms, stopwords: new Set([...ZH_STOPWORDS, ...EN_STOPWORDS]) };

/** Both question entry points use the same SAG2 retrieval, judge selection and cancellation. */
export async function knowledgeRetriever(
  indexer: VaultIndexer,
  scope: SearchScope,
  session: AskSession,
  reserveCall: () => void = () => undefined,
) {
  const jev = await systemOneTarget();
  const judge = jev
    ? createSystemOneJudge({
        target: jev,
        score: async (options) => {
          reserveCall();
          return session.trackJudge(() =>
            scoreWithSystemOne({ ...options, signal: session.signal }),
          );
        },
      })
    : createAiJudge({
        generate: async (messages, options) => {
          reserveCall();
          return session.trackJudge(() =>
            generateText(messages, 'judge', { ...options, signal: session.signal }),
          );
        },
      });
  const retriever = new DeepRetriever(indexer, judge, segmenter);
  return {
    retrieve: (question: string) =>
      retriever.retrieve(question, {
        signal: session.signal,
        scope,
        onProgress: (event) => session.retrieval(event),
        ...(jev ? { budget: { threshold: SYSTEMONE_THRESHOLD } } : {}),
      }),
  };
}
