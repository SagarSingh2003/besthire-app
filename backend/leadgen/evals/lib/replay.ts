// Recorded-page replay: an HttpGetter backed only by the dataset's saved HTML.
// Any URL that was not recorded is a 404 - the eval never touches the network.

import type { HttpGetter } from "../../src/lib/resolve/resolve.js";

export interface ReplayHttp extends HttpGetter {
  fetched: string[];
}

export function replayHttp(pages: Record<string, string>): ReplayHttp {
  const fetched: string[] = [];
  return {
    fetched,
    get: async (url: string) => {
      fetched.push(url);
      const body = pages[url];
      if (body === undefined) return { status: 404, body: "" };
      return { status: 200, body };
    },
  };
}
