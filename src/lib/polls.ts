import type { Poll } from '#lib/types.ts';

export const MAX_POLL_QUESTION = 120;
export const MAX_POLL_OPTION = 80;
export const MAX_POLL_OPTIONS = 30;

/** The options the member chose. */
export function pollAnswer(poll: Poll, memberId: string): string[] {
  return poll.options
    .filter((option) => option.votes.includes(memberId))
    .map((option) => option.id);
}

const replace = (ids: string[], id: string, present: boolean) =>
  present === ids.includes(id) ? ids : present ? [...ids, id] : ids.filter((entry) => entry !== id);

/** The poll as it will look once the member's answer is saved. */
export function withPollAnswer(poll: Poll, memberId: string, answer: string[]): Poll {
  return {
    ...poll,
    options: poll.options.map((option) => ({
      ...option,
      votes: replace(option.votes, memberId, answer.includes(option.id))
    })),
    waiting: replace(poll.waiting, memberId, !answer.length)
  };
}

export function toggledAnswer(poll: Poll, memberId: string, optionId: string): string[] {
  const options = pollAnswer(poll, memberId);
  if (options.includes(optionId)) return options.filter((id) => id !== optionId);
  return poll.multiple ? [...options, optionId] : [optionId];
}

export function waitingPolls(polls: Poll[], memberId: string | null | undefined) {
  return polls.filter((poll) => !poll.closed && !!memberId && poll.waiting.includes(memberId));
}

/** Votes of the leading options, or 0 when nobody has voted. */
export function leadingVotes(poll: Poll) {
  return Math.max(0, ...poll.options.map((option) => option.votes.length));
}
