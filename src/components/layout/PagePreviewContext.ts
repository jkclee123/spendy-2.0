import { createContext, useContext } from "react";

export const PagePreviewContext = createContext(false);

export function usePagePreview() {
  return useContext(PagePreviewContext);
}
