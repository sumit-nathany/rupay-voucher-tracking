import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

// Gate every route behind a valid Supabase session. Membership/workspace
// resolution needs Postgres, which the edge runtime can't reach, so it happens
// in getCtx() (src/lib/session.ts) on every server action / data read.
export async function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const hasSupabaseCookie = request.cookies.getAll().some((c) => c.name.startsWith('sb-'));
  // Skip Supabase Auth HTTPS round-trip on unauthenticated /auth/* visits.
  if (pathname.startsWith('/auth') && !hasSupabaseCookie) {
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        list.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  const { data, error } = await supabase.auth.getClaims();
  if ((error || !data?.claims?.sub) && !request.nextUrl.pathname.startsWith('/auth') && !request.nextUrl.pathname.startsWith('/api/webhooks')) {
    const url = request.nextUrl.clone();
    url.pathname = '/auth/login';
    url.search = '';
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|api/webhooks(?:/|$)|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)'],
};
