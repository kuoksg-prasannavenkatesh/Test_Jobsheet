sap.ui.define([], function () {
    "use strict";

    return {
        /**
         * Extract email and role from URL
         * Checks both hash query string and regular query string
         * @returns {Object} Object containing email and role
         */
        getUrlParams: function () {
            try {
                const sHash = window.location.hash;
                const sSearch = window.location.search;

                let sEmail = null;
                let sRole = null;

                // Try to get params from query string in hash (after #)
                if (sHash && sHash.includes('?')) {
                    const sHashQuery = sHash.split('?')[1];
                    const oHashParams = new URLSearchParams(sHashQuery);
                    sEmail = oHashParams.get('email');
                    sRole = oHashParams.get('role');
                }

                // If not found, try regular query string
                if (!sEmail && sSearch) {
                    const oSearchParams = new URLSearchParams(sSearch);
                    sEmail = oSearchParams.get('email');
                    sRole = oSearchParams.get('role');
                }

                // Decode and return
                const decodedEmail = sEmail ? decodeURIComponent(sEmail) : null;
                const decodedRole = sRole ? decodeURIComponent(sRole) : null;

                return {
                    email: decodedEmail,
                    role: decodedRole
                };

            } catch (err) {
                console.error("Error extracting URL params:", err);
                return {
                    email: null,
                    role: null
                };
            }
        }
    };
});