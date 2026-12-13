'use strict';

// mcpBenchLogin.js — an MCP access token for the question runner's MCP door, got the way a real MCP client gets one: Dynamic
// Client Registration, then the authorization-code flow with PKCE through the server's own login and consent pages, then the
// token endpoint (EDUcoreDmeOntology finish, phase S2, 2026-12-12; JOCULAR_EASEL's ruling: log in through the bench's OAuth flow
// as a bench user, never mint a token from a signing key). The walk is the one server/test/oidc-credential-text-only.test.js
// drives, against a running server instead of a mounted one.
//
// The server names its issuer (an https origin, e.g. https://qbook.work) in every absolute redirect; the walk sends each such URL
// to the base URL it was given instead, so a server reached on localhost can be logged into; each request carries
// X-Forwarded-Proto: https, as nginx's would, because the provider sets Secure cookies only on a request it sees as https. The password is read from a
// credential file ({ username, password }, mode 0600) and is never printed, logged or returned; neither is the token, except to
// the caller.
//
//   obtainMcpAccessToken({ baseUrl, credentialFilePath }, callback(errorText, { accessToken, resource, issuer, clientRefId }))
//   pkcePairOf() -> { codeVerifier, codeChallenge } (pure but random)
//   issuerRewrittenUrlFor({ locationText, issuer, baseUrl }) -> absolute URL on baseUrl (pure)
//   csrfOf(pageText), interactionUidOf(text) (pure)

const fs = require('fs');
const http = require('http');
const crypto = require('crypto');

const SCOPE_TEXT = 'openid offline_access dme:read';
const CLIENT_NAME = 'askMilo question set runner (bench MCP door)';
// a loopback redirect, which the DCR guard admits on any port; nothing listens there: the code is read from the Location header
const REDIRECT_URI = 'http://127.0.0.1:9/questionSetRunnerCallback';
const MAX_HOP_COUNT = 20;

const base64UrlOf = (byteBuffer) => byteBuffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const pkcePairOf = () => {
	const codeVerifier = base64UrlOf(crypto.randomBytes(32));
	return { codeVerifier, codeChallenge: base64UrlOf(crypto.createHash('sha256').update(codeVerifier).digest()) };
};
const csrfOf = (pageText) => (pageText.match(/name="csrf" value="([^"]+)"/) || [])[1];
const interactionUidOf = (text) => ((text || '').match(/interaction\/([^/?"]+)/) || [])[1];
const issuerRewrittenUrlFor = ({ locationText, issuer, baseUrl }) => {
	if (/^https?:/.test(locationText)) {
		return locationText.startsWith(issuer) ? `${baseUrl}${locationText.slice(issuer.length)}` : locationText;
	}
	return `${baseUrl}${locationText}`;
};

// one request with a cookie jar; callback({ statusCode, headers, bodyText }) — a transport failure is statusCode 0 with its message
const sendRequestWith = (cookieJar) => ({ method, url, formText, jsonBody }, callback) => {
	const requestUrl = new URL(url);
	const bodyText = jsonBody !== undefined ? JSON.stringify(jsonBody) : formText;
	// the server marks its OAuth cookies Secure and trusts its proxy (oauth-provider.js: provider.proxy = true), as it sits behind
	// nginx's TLS in every instance; a direct http request says what nginx says, or the provider refuses to set its cookies
	const headerObject = { 'X-Forwarded-Proto': 'https' };
	if (Object.keys(cookieJar).length) {
		headerObject.Cookie = Object.entries(cookieJar).map(([cookieName, cookieText]) => `${cookieName}=${cookieText}`).join('; ');
	}
	if (bodyText !== undefined) {
		headerObject['Content-Type'] = jsonBody !== undefined ? 'application/json' : 'application/x-www-form-urlencoded';
		headerObject['Content-Length'] = Buffer.byteLength(bodyText);
	}
	const httpRequest = http.request({ method, hostname: requestUrl.hostname, port: requestUrl.port, path: requestUrl.pathname + requestUrl.search, headers: headerObject }, (httpResponse) => {
		const chunkList = [];
		httpResponse.on('data', (chunk) => chunkList.push(chunk));
		httpResponse.on('end', () => {
			(httpResponse.headers['set-cookie'] || []).forEach((cookieLine) => {
				const [cookiePair] = cookieLine.split(';');
				const separatorIndex = cookiePair.indexOf('=');
				cookieJar[cookiePair.slice(0, separatorIndex).trim()] = cookiePair.slice(separatorIndex + 1);
			});
			callback({ statusCode: httpResponse.statusCode, headers: httpResponse.headers, bodyText: Buffer.concat(chunkList).toString('utf8') });
		});
	});
	httpRequest.on('error', (requestError) => callback({ statusCode: 0, headers: {}, bodyText: requestError.message }));
	if (bodyText !== undefined) {
		httpRequest.write(bodyText);
	}
	httpRequest.end();
};

const readCredential = (credentialFilePath) => {
	if (!credentialFilePath || !fs.existsSync(credentialFilePath)) {
		return { refusalText: `the MCP door's credential file ${JSON.stringify(credentialFilePath)} does not exist` };
	}
	if ((fs.statSync(credentialFilePath).mode & 0o077) !== 0) {
		return { refusalText: `the credential file ${credentialFilePath} is readable by others than its owner; it must be mode 0600` };
	}
	const credential = JSON.parse(fs.readFileSync(credentialFilePath, 'utf8'));
	if (typeof credential.username !== 'string' || typeof credential.password !== 'string' || !credential.username || !credential.password) {
		return { refusalText: `the credential file ${credentialFilePath} lacks username or password` };
	}
	return { credential };
};

const obtainMcpAccessToken = ({ baseUrl, credentialFilePath }, callback) => {
	const credentialRead = readCredential(credentialFilePath);
	if (credentialRead.refusalText) {
		callback(`mcpBenchLogin: ${credentialRead.refusalText}`);
		return;
	}
	const { username, password } = credentialRead.credential;
	const sendRequest = sendRequestWith({});
	sendRequest({ method: 'GET', url: `${baseUrl}/.well-known/oauth-protected-resource` }, (resourceResponse) => {
		const resourceMetadata = resourceResponse.statusCode === 200 ? JSON.parse(resourceResponse.bodyText) : null;
		if (!resourceMetadata || !resourceMetadata.resource || !Array.isArray(resourceMetadata.authorization_servers) || !resourceMetadata.authorization_servers.length) {
			callback(`mcpBenchLogin: ${baseUrl} publishes no oauth-protected-resource metadata (${resourceResponse.statusCode})`);
			return;
		}
		const { resource } = resourceMetadata;
		const issuer = resourceMetadata.authorization_servers[0];
		const localUrlOf = (locationText) => issuerRewrittenUrlFor({ locationText, issuer, baseUrl });
		sendRequest({ method: 'POST', url: `${baseUrl}/oauth/register`, jsonBody: { client_name: CLIENT_NAME, redirect_uris: [REDIRECT_URI], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', scope: SCOPE_TEXT } }, (registerResponse) => {
			const clientRecord = /^\s*\{/.test(registerResponse.bodyText) ? JSON.parse(registerResponse.bodyText) : {};
			if (registerResponse.statusCode !== 201 || !clientRecord.client_id) {
				callback(`mcpBenchLogin: client registration refused (${registerResponse.statusCode}): ${registerResponse.bodyText.slice(0, 200)}`);
				return;
			}
			const clientRefId = clientRecord.client_id;
			const { codeVerifier, codeChallenge } = pkcePairOf();
			const followStep = (method, url, formText, hopCount) => sendRequest({ method, url, formText }, (response) => {
				if (hopCount > MAX_HOP_COUNT) {
					callback(`mcpBenchLogin: more than ${MAX_HOP_COUNT} steps without a code`);
					return;
				}
				if ([302, 303].includes(response.statusCode)) {
					const nextUrl = localUrlOf(response.headers.location);
					if (nextUrl.startsWith(`${REDIRECT_URI}?`)) {
						const redirectParams = new URL(nextUrl).searchParams;
						if (!redirectParams.get('code')) {
							callback(`mcpBenchLogin: the authorization ended without a code: ${redirectParams.get('error')} ${redirectParams.get('error_description')}`);
							return;
						}
						sendRequest({ method: 'POST', url: `${baseUrl}/oauth/token`, formText: new URLSearchParams({ grant_type: 'authorization_code', code: redirectParams.get('code'), redirect_uri: REDIRECT_URI, client_id: clientRefId, code_verifier: codeVerifier, resource }).toString() }, (tokenResponse) => {
							const tokenAnswer = /^\s*\{/.test(tokenResponse.bodyText) ? JSON.parse(tokenResponse.bodyText) : {};
							if (!tokenAnswer.access_token) {
								callback(`mcpBenchLogin: the token endpoint answered ${tokenResponse.statusCode} ${(tokenAnswer.error || '')} ${(tokenAnswer.error_description || '')}`);
								return;
							}
							callback('', { accessToken: tokenAnswer.access_token, resource, issuer, clientRefId });
						});
						return;
					}
					followStep('GET', nextUrl, undefined, hopCount + 1);
					return;
				}
				const interactionUid = interactionUidOf((response.bodyText.match(/interaction\/[^/?"]+\/(?:login|confirm)/) || [])[0]) || interactionUidOf(url);
				if (response.statusCode === 200 && /name="password"/.test(response.bodyText) && hopCount < MAX_HOP_COUNT) {
					if (/class="err/.test(response.bodyText) && method === 'POST') {
						callback(`mcpBenchLogin: the login page refused the bench user: ${response.bodyText.replace(/<style[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200)}`);
						return;
					}
					followStep('POST', `${baseUrl}/oauth/interaction/${interactionUid}/login`, new URLSearchParams({ username, password, csrf: csrfOf(response.bodyText) }).toString(), hopCount + 1);
					return;
				}
				if (response.statusCode === 200 && /\/confirm/.test(response.bodyText)) {
					followStep('POST', `${baseUrl}/oauth/interaction/${interactionUid}/confirm`, new URLSearchParams({ decision: 'allow', csrf: csrfOf(response.bodyText) }).toString(), hopCount + 1);
					return;
				}
				callback(`mcpBenchLogin: the flow stopped at ${response.statusCode} ${url.replace(/\?.*$/, '')}: ${response.bodyText.replace(/<style[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200)}`);
			});
			followStep('GET', `${baseUrl}/oauth/authorize?${new URLSearchParams({ client_id: clientRefId, response_type: 'code', redirect_uri: REDIRECT_URI, scope: SCOPE_TEXT, code_challenge: codeChallenge, code_challenge_method: 'S256', resource, state: crypto.randomBytes(8).toString('hex') }).toString()}`, undefined, 0);
		});
	});
};

module.exports = Object.freeze({ obtainMcpAccessToken, pkcePairOf, issuerRewrittenUrlFor, csrfOf, interactionUidOf, SCOPE_TEXT, REDIRECT_URI });
