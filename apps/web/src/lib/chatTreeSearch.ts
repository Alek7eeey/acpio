import type { ChatTreeElementId } from "@acpio/shared";

const CHAT_TREE_STORAGE_ORDER: ChatTreeElementId[] = ["pin", "archive", "more"];

export function toggleChatTreeElement(
  elements: ChatTreeElementId[],
  id: ChatTreeElementId,
): ChatTreeElementId[] {
  const next = elements.includes(id)
    ? elements.filter((v) => v !== id)
    : [...elements, id];
  return CHAT_TREE_STORAGE_ORDER.filter((v) => next.includes(v));
}
