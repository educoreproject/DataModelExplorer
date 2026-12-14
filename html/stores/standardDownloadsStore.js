// @concept: [[DataModelExplorer]]
// @concept: [[PiniaStorePattern]]
// @concept: [[AuthenticatedApiCall]]
//
// STANDARD DOWNLOADS STORE (WORKORDER-standardDownloads-101526)
//
// Holds the golden's downloads manifest as POST /api/standard-downloads-manifest answered it (every entry, unfiltered:
// the Downloads page and the explorer's Downloads section filter it themselves, so a filter change costs no request),
// and fetches one zip at a time from POST /api/standard-downloads-file. A fetched zip is checked against the manifest's
// sha256 in the browser before it is handed to the person, and a mismatch is reported, never saved. Neither the page
// nor the explorer touches axios.
// ⟪educoreForge ML3.1c⟫ It also holds the PUBLICATION listing (POST /api/standard-downloads-publications): the gold's published
// mapping sets, their registries and contexts, and the card download per hub release; a listed file is fetched from POST
// /api/standard-downloads-publication-file and checked against the listing's sha256 the same way.
// All four endpoints are public (TQ, 2026-10-30: "all public"), so a visitor who is not signed in sends no Authorization
// header (getAuthTokenProperty would send 'Bearer undefined') and a signed-in person sends their token.

import axios from 'axios';
import { useLoginStore } from '@/stores/loginStore';

const standardDownloadsStoreInitObject = {
	manifest: null,
	manifestLoading: false,
	statusMsg: '',
	manifestUnpublished: false,
	downloadingDownloadId: '',
	downloadStatusMsg: '',
	lastSavedDownloadId: '',
	publication: null,
	publicationLoading: false,
	publicationStatusMsg: '',
};

const authHeadersOf = (loginStore) => (loginStore.authtoken ? { ...loginStore.getAuthTokenProperty } : {});

const MANIFEST_URL = '/api/standard-downloads-manifest';
const FILE_URL = '/api/standard-downloads-file';
const PUBLICATION_URL = '/api/standard-downloads-publications';
const PUBLICATION_FILE_URL = '/api/standard-downloads-publication-file';

// a refusal arrives as text (or, for a file request made as a blob, as a Blob of text)
const refusalTextOf = async (error, operationName) => {
	const responseData = error.response?.data;
	if (typeof responseData === 'string' && responseData) return responseData;
	if (responseData instanceof Blob) return (await responseData.text()) || error.message;
	return error.message || `the ${operationName} request failed`;
};

// ⟪odite P6, 2026-12-06⟫ a refusal whose name is listed here means the graph has no downloads published yet: a state, not a
// fault, so it sets manifestUnpublished and leaves statusMsg empty, and the page and the explorer say so as a plain notice.
// Every other refusal stays an error. A refusal's text begins with its name and a colon (refusalOf on the server).
export const UNPUBLISHED_REFUSAL_NAME_LIST = Object.freeze(['downloadsAbsentForGolden']);
export const refusalNameOf = (refusalText) => String(refusalText).split(':')[0].trim();

const sha256HexOf = async (arrayBuffer) => {
	const digestBuffer = await crypto.subtle.digest('SHA-256', arrayBuffer);
	return Array.from(new Uint8Array(digestBuffer)).map((oneByte) => oneByte.toString(16).padStart(2, '0')).join('');
};

export const useStandardDownloadsStore = defineStore('standardDownloadsStore', {
	state: () => ({ ...standardDownloadsStoreInitObject }),

	getters: {
		entryList: (state) => (state.manifest ? state.manifest.entryList : []),
		// the entries of one standard, source first
		entryListOfStandardKey() {
			return (standardKey) => this.entryList.filter((oneEntry) => oneEntry.standardKey === standardKey).sort((left, right) => (left.facet === 'source' ? -1 : 1) - (right.facet === 'source' ? -1 : 1));
		},
		publicationEntryList: (state) => (state.publication ? state.publication.entryList : []),
		standardKeyListOfFamily() {
			return (standardFamily) => [...new Set(this.entryList.filter((oneEntry) => oneEntry.family === standardFamily).map((oneEntry) => oneEntry.standardKey))];
		},
	},

	actions: {
		// loads the manifest once; a second call answers from what is held unless reload is asked for
		async loadManifest({ reload = false } = {}) {
			if (this.manifest && !reload) return true;
			const loginStore = useLoginStore();
			this.manifestLoading = true;
			this.statusMsg = '';
			this.manifestUnpublished = false;
			try {
				const response = await axios.post(MANIFEST_URL, {}, { headers: { ...authHeadersOf(loginStore), 'Content-Type': 'application/json' } });
				const manifest = Array.isArray(response.data) ? response.data[0] : null;
				if (!manifest || !Array.isArray(manifest.entryList)) {
					this.statusMsg = 'the server answered without a downloads manifest';
					this.manifest = null;
					return false;
				}
				this.manifest = manifest;
				return true;
			} catch (error) {
				this.manifest = null;
				const manifestRefusalText = await refusalTextOf(error, 'downloads manifest');
				if (UNPUBLISHED_REFUSAL_NAME_LIST.includes(refusalNameOf(manifestRefusalText))) {
					this.manifestUnpublished = true;
					return false;
				}
				this.statusMsg = manifestRefusalText;
				return false;
			} finally {
				this.manifestLoading = false;
			}
		},

		// loads the publication listing once; a gold with nothing published answers its refusal, shown beside the standards
		async loadPublication({ reload = false } = {}) {
			if (this.publication && !reload) return true;
			const loginStore = useLoginStore();
			this.publicationLoading = true;
			this.publicationStatusMsg = '';
			try {
				const response = await axios.post(PUBLICATION_URL, {}, { headers: { ...authHeadersOf(loginStore), 'Content-Type': 'application/json' } });
				const publication = Array.isArray(response.data) ? response.data[0] : null;
				if (!publication || !Array.isArray(publication.entryList)) {
					this.publicationStatusMsg = 'the server answered without a publication listing';
					this.publication = null;
					return false;
				}
				this.publication = publication;
				return true;
			} catch (error) {
				this.publication = null;
				this.publicationStatusMsg = await refusalTextOf(error, 'publication listing');
				return false;
			} finally {
				this.publicationLoading = false;
			}
		},

		// fetches one published file, checks it against the listing's sha256, and hands it to the browser to save under its
		// flattened path (two versions' set.sssom.tsv never collide)
		async downloadPublicationEntry(entry) {
			const loginStore = useLoginStore();
			this.downloadingDownloadId = entry.downloadId;
			this.downloadStatusMsg = '';
			try {
				const response = await axios.post(PUBLICATION_FILE_URL, { downloadId: entry.downloadId }, { headers: { ...authHeadersOf(loginStore), 'Content-Type': 'application/json' }, responseType: 'blob' });
				const fileArrayBuffer = await response.data.arrayBuffer();
				const receivedSha256 = await sha256HexOf(fileArrayBuffer);
				const saveFileName = entry.relativePath.split('/').join('_');
				if (receivedSha256 !== entry.sha256) {
					this.downloadStatusMsg = `${saveFileName} arrived damaged (sha256 ${receivedSha256}, the listing says ${entry.sha256}); it was not saved`;
					return false;
				}
				const objectUrl = URL.createObjectURL(new Blob([fileArrayBuffer], { type: response.data.type || 'application/octet-stream' }));
				const saveLink = document.createElement('a');
				saveLink.href = objectUrl;
				saveLink.download = saveFileName;
				document.body.appendChild(saveLink);
				saveLink.click();
				saveLink.remove();
				setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
				this.lastSavedDownloadId = entry.downloadId;
				return true;
			} catch (error) {
				this.downloadStatusMsg = await refusalTextOf(error, 'download');
				return false;
			} finally {
				this.downloadingDownloadId = '';
			}
		},

		// fetches one zip, checks it against the manifest's sha256, and hands it to the browser to save
		async downloadEntry(entry) {
			const loginStore = useLoginStore();
			this.downloadingDownloadId = entry.downloadId;
			this.downloadStatusMsg = '';
			try {
				const response = await axios.post(FILE_URL, { downloadId: entry.downloadId }, { headers: { ...authHeadersOf(loginStore), 'Content-Type': 'application/json' }, responseType: 'blob' });
				const zipArrayBuffer = await response.data.arrayBuffer();
				const receivedSha256 = await sha256HexOf(zipArrayBuffer);
				if (receivedSha256 !== entry.sha256) {
					this.downloadStatusMsg = `${entry.fileName} arrived damaged (sha256 ${receivedSha256}, the manifest says ${entry.sha256}); it was not saved`;
					return false;
				}
				const objectUrl = URL.createObjectURL(new Blob([zipArrayBuffer], { type: 'application/zip' }));
				const saveLink = document.createElement('a');
				saveLink.href = objectUrl;
				saveLink.download = entry.fileName;
				document.body.appendChild(saveLink);
				saveLink.click();
				saveLink.remove();
				setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
				this.lastSavedDownloadId = entry.downloadId;
				return true;
			} catch (error) {
				this.downloadStatusMsg = await refusalTextOf(error, 'download');
				return false;
			} finally {
				this.downloadingDownloadId = '';
			}
		},
	},
});
