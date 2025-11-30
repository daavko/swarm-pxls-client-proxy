function setProxiedRequestHeaders(proxiedRequest: Request, requestUrl: URL, useOriginHeader = true): void {
    if (useOriginHeader && proxiedRequest.headers.has('Origin')) {
        proxiedRequest.headers.set('Origin', requestUrl.origin);
    }
    if (proxiedRequest.headers.has('Referer')) {
        proxiedRequest.headers.set('Referer', requestUrl.origin + '/');
    }
    if (proxiedRequest.headers.has('Host')) {
        proxiedRequest.headers.set('Host', requestUrl.host);
    }
}

function setForwardHeaders(proxiedRequest: Request, originalRequest: Request): void {
    // const cfConnectingIp = originalRequest.headers.get('cf-connecting-ip');
    // if (cfConnectingIp != null) {
    //     proxiedRequest.headers.set('X-Forwarded-For', cfConnectingIp);
    //     proxiedRequest.headers.set('Forwarded', `for=${cfConnectingIp}`);
    // }
}

function setCorsHeaders(request: Request, response: Response): void {
    response.headers.set('Access-Control-Allow-Origin', request.headers.get('Origin') ?? '*');
    response.headers.set('Access-Control-Allow-Methods', 'GET,HEAD,POST,OPTIONS');
    response.headers.set('Access-Control-Allow-Credentials', 'true');
    response.headers.set('Access-Control-Max-Age', '86400');
}

async function doGenericCorsRequest(
    request: Request,
    originalRequest: Request,
    useOriginHeader = true,
): Promise<Response> {
    if (request.method === 'OPTIONS') {
        const response = new Response(null, { status: 204 });
        setCorsHeaders(originalRequest, response);
        response.headers.set(
            'Access-Control-Allow-Headers',
            request.headers.get('Access-Control-Request-Headers') ?? '',
        );
        response.headers.append('Vary', 'Origin, Access-Control-Request-Headers');
        return response;
    } else {
        const proxiedRequest = new Request(request);
        const requestUrl = new URL(request.url);
        setProxiedRequestHeaders(proxiedRequest, requestUrl, useOriginHeader);
        setForwardHeaders(proxiedRequest, originalRequest);
        const originalResponse = await fetch(proxiedRequest);
        const response = new Response(originalResponse.body, originalResponse);
        setCorsHeaders(originalRequest, response);
        response.headers.append('Vary', 'Origin');
        return response;
    }
}

async function doSimpleProxiedRequest(request: Request): Promise<Response> {
    const proxiedRequest = new Request(request);
    const requestUrl = new URL(request.url);
    setProxiedRequestHeaders(proxiedRequest, requestUrl);
    setForwardHeaders(proxiedRequest, request);
    return fetch(proxiedRequest);
}

export default {
    async fetch(request): Promise<Response> {
        const url = new URL(request.url);
        if (url.protocol === 'http:') {
            url.protocol = 'https:';
        }
        if (url.pathname === '/') {
            return new Response('healthy', { status: 200 });
        } else if (url.pathname.startsWith('/pxls/')) {
            const requestPath = url.pathname.replace('/pxls', '');
            if (requestPath === '/') {
                return new Response(null, { status: 400 });
            }

            const newUrl = new URL(requestPath, url.protocol + '//pxls.space');
            newUrl.search = url.search;

            const proxiedRequest = new Request(newUrl, request);

            if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
                return doSimpleProxiedRequest(proxiedRequest);
            } else {
                const response = await doGenericCorsRequest(proxiedRequest, request, false);
                if (!response.headers.has('Set-Cookie')) {
                    return response;
                }

                const setCookieHeaders = response.headers.getSetCookie();
                response.headers.delete('Set-Cookie');
                for (const setCookieHeader of setCookieHeaders) {
                    if (setCookieHeader.startsWith('pxls-token=')) {
                        let parts = setCookieHeader.split(';').map((part) => part.trim());
                        for (let i = 0; i < parts.length; i++) {
                            const [key, value] = parts[i].split('=');
                            if (key.toLowerCase() === 'domain' && value.includes('pxls.space')) {
                                parts[i] = 'Domain=localhost';
                            }
                        }
                        // set SameSite=None for requests coming with Origin: localhost
                        const origin = request.headers.get('Origin') ?? '';
                        const originUrl = new URL(origin);
                        if (originUrl.hostname === 'localhost' || originUrl.hostname === '127.0.0.1') {
                            parts = parts.filter((part) => !part.toLowerCase().startsWith('samesite='));
                            parts.push('SameSite=None');
                            parts.push('Secure');
                        }
                        response.headers.append('Set-Cookie', parts.join('; '));
                    } else {
                        response.headers.append('Set-Cookie', setCookieHeader);
                    }
                }
                return response;
            }
        } else if (
            url.pathname.startsWith('/imageproxy/') &&
            (request.method === 'GET' || request.method === 'OPTIONS')
        ) {
            const encodedUrl = url.pathname.replace('/imageproxy/', '');
            const decodedUrl = decodeURIComponent(encodedUrl);

            return doGenericCorsRequest(new Request(decodedUrl, request), request);
        } else {
            return new Response(null, { status: 404 });
        }
    },
} satisfies ExportedHandler<Env>;
