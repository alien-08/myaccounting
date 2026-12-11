import { createClient } from "@supabase/supabase-js";
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const supabase = url && key ? createClient(url, key) : null;

// The API returns at most 1,000 rows per request, so read page by page.
export async function paged(query: () => any): Promise<{ data: any[]; error: { message: string } | null }> {
  const data: any[] = [];
  for (let from = 0; ; from += 1000) {
    const page = await query().range(from, from + 999);
    if (page.error) return { data: [], error: page.error };
    data.push(...page.data);
    if (page.data.length < 1000) return { data, error: null };
  }
}
