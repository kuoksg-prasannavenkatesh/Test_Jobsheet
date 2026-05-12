sap.ui.define([
    "sap/m/MessageBox",
    "sap/m/MessageToast",
    "kuokjobsheet/model/api"
], function (MessageBox, MessageToast, API) {
    "use strict";

    const BASIC_USER = API.USER_NAME;
    const BASIC_PASS = API.PASSWORD;
    const PROXY_BASE = API.BASE_URL;

    return {
        /**
         * Fetch shift master data from SAP OData service
         * @param {string} day - Day of the week
         * @param {string} shiftCode - Shift code
         * @returns {Promise} Shift master data or null
         */

        fetchShiftMasterData: async function (day, shiftCode) {
            if (!day || !shiftCode) {
                console.warn(" Day or ShiftCode is missing");
                return null;
            }

            const url = PROXY_BASE +
                API.SHIFT_MASTER +
                "?$filter=day_js eq '" + day?.toLocaleUpperCase() + "' and shift_code eq '" + shiftCode + "'";
            // "?$filter=day_js eq '" + "MONDAY" + "' and shift_code eq '" + "ID_PROD" + "'";

            try {
                const response = await fetch(url, {
                    method: "GET",
                    headers: {
                        "Authorization": "Basic " + btoa(BASIC_USER + ":" + BASIC_PASS),
                        "Accept": "application/json"
                    }
                });

                console.log("======================", response)

                if (!response.ok) {
                    throw new Error("API Error: " + response.status);
                }

                const data = await response.json();
                const results = data?.d?.results || [];

                if (results.length === 0) {
                    console.warn(" No shift master data found for day:", day, "shift:", shiftCode);
                    return null;
                }

                const shiftData = results[0];
                console.log(" Shift Master Data Retrieved:", shiftData);

                return this._normalizeShiftData(shiftData);
            } catch (err) {
                console.error(" Error fetching Shift Master:", err);
                return null;
            }
        },

        /**
         * Normalize shift data - convert HHMMSS format to HH:MM:SS
         * @param {object} rawData - Raw shift data from API
         * @returns {object} Normalized shift data
         */
        _normalizeShiftData: function (rawData) {
            return {
                day: rawData.day_js || "",
                shiftCode: rawData.shift_code || "",
                norStartTime: this._formatTimeString(rawData.nor_start_time),
                norEndTime: this._formatTimeString(rawData.nor_end_time),
                breaks: this._extractBreakIntervals(rawData)
            };
        },

        /**
         * Extract all break intervals from shift data
         * @param {object} rawData - Raw shift data
         * @returns {array} Array of break objects {startTime, endTime}
         */
        _extractBreakIntervals: function (rawData) {
            const breaks = [];

            // Define all possible break fields
            const breakPairs = [
                { start: "lbrek_start_time", end: "lbrek_end_time" },      // Lunch break
                { start: "tbrek_start_time", end: "tbrek_end_time" },      // Tea break
                { start: "tbrek_start_time1", end: "tbrek_end_time1" },    // Tea break 1
                { start: "tbrek_start_time2", end: "tbrek_end_time2" },    // Tea break 2
                { start: "tbrek_start_time3", end: "tbrek_end_time3" },    // Tea break 3
                { start: "dbreak_start_time", end: "dbreak_end_time" }     // Daily break
            ];

            breakPairs.forEach(pair => {
                const startTime = rawData[pair.start];
                const endTime = rawData[pair.end];

                // Only add if both times exist and are not empty
                if (startTime && endTime && startTime.trim() !== "" && endTime.trim() !== "") {
                    const formattedStart = this._formatTimeString(startTime);
                    const formattedEnd = this._formatTimeString(endTime);

                    if (formattedStart && formattedEnd) {
                        breaks.push({
                            startTime: formattedStart,
                            endTime: formattedEnd
                        });
                    }
                }
            });

            console.log("🔍 Extracted " + breaks.length + " break intervals");
            return breaks;
        },

        /**
         * Format time string from HHMMSS to HH:MM:SS
         * @param {string|number} timeValue - Time in HHMMSS or HH:MM:SS format
         * @returns {string} Formatted time HH:MM:SS or empty if invalid
         */
        _formatTimeString: function (timeValue) {
            if (!timeValue) return "";

            const strTime = String(timeValue).trim();

            // Already formatted as HH:MM:SS
            if (strTime.includes(":") && strTime.length === 8) {
                return strTime;
            }

            // HHMMSS format (6 digits)
            if (strTime.length === 6 || strTime.length === 5) {
                const padded = strTime.padStart(6, "0");
                const hours = padded.substring(0, 2);
                const minutes = padded.substring(2, 4);
                const seconds = padded.substring(4, 6);

                // Validate ranges
                const h = parseInt(hours, 10);
                const m = parseInt(minutes, 10);
                const s = parseInt(seconds, 10);

                if (h >= 0 && h < 24 && m >= 0 && m < 60 && s >= 0 && s < 60) {
                    return hours + ":" + minutes + ":" + seconds;
                }
            }

            console.warn(" Could not format time:", timeValue);
            return "";
        },

        /**
         * Convert HH:MM:SS to seconds since midnight
         * @param {string} timeStr - Time in HH:MM:SS format
         * @returns {number} Seconds since midnight
         */
        timeToSeconds: function (timeStr) {
            if (!timeStr) return 0;

            const parts = timeStr.split(":");
            const hours = parseInt(parts[0], 10) || 0;
            const minutes = parseInt(parts[1], 10) || 0;
            const seconds = parseInt(parts[2], 10) || 0;

            return hours * 3600 + minutes * 60 + seconds;
        },

        /**
         * Validate if a time falls within any break interval
         * @param {string} timeStr - Time to validate (HH:MM:SS)
         * @param {array} breaks - Array of break intervals
         * @returns {object|null} Break object if time overlaps, null otherwise
         */
        getOverlappingBreak: function (timeStr, breaks) {
            if (!timeStr || !breaks || breaks.length === 0) return null;

            const timeSeconds = this.timeToSeconds(timeStr);

            for (let i = 0; i < breaks.length; i++) {
                const breakInterval = breaks[i];
                const startSeconds = this.timeToSeconds(breakInterval.startTime);
                const endSeconds = this.timeToSeconds(breakInterval.endTime);

                // Check if time falls within break (inclusive of boundaries)
                if (timeSeconds >= startSeconds && timeSeconds <= endSeconds) {
                    return breakInterval;
                }
            }

            return null;
        },

        /**
         * Check if a time range overlaps with any break interval
         * @param {string} startTime - Start time (HH:MM:SS)
         * @param {string} endTime - End time (HH:MM:SS)
         * @param {array} breaks - Array of break intervals
         * @returns {object|null} Overlapping break or null
         */
        getOverlappingBreakRange: function (startTime, endTime, breaks) {
            if (!startTime || !endTime || !breaks || breaks.length === 0) {
                return null;
            }

            let startSec = this.timeToSeconds(startTime);
            let endSec = this.timeToSeconds(endTime);

            // Overnight jobsheet
            if (endSec < startSec) {
                endSec += 86400;
            }

            for (let i = 0; i < breaks.length; i++) {
                let bStart = this.timeToSeconds(breaks[i].startTime);
                let bEnd = this.timeToSeconds(breaks[i].endTime);

                // Overnight break
                if (bEnd < bStart) {
                    bEnd += 86400;
                }

                if (startSec < bEnd && endSec > bStart) {
                    return breaks[i];
                }
            }

            return null;
        },


        /**
         * Validate Time From based on shift rules
         * @param {string} timeFrom - Proposed Time From (HH:MM:SS)
         * @param {object} shiftData - Shift master data
         * @returns {object} {valid: boolean, message: string}
         */
        validateTimeFrom: function (timeFrom, shiftData) {
    if (!timeFrom || !shiftData) {
        return { valid: false, message: "Invalid parameters" };
    }

    const timeFromSec = this.timeToSeconds(timeFrom);
    const norStartSec = this.timeToSeconds(shiftData.norStartTime);
    const norEndSec   = this.timeToSeconds(shiftData.norEndTime);

    /**
     * 🌙 NIGHT SHIFT DETECTION
     * Example: 19:00 → 05:00
     */
    const isNightShift = norEndSec < norStartSec;

    if (isNightShift) {
        /**
         * Valid if:
         * - Same day: >= shift start (19:00 → 23:59)
         * - Next day: <= shift end   (00:00 → 05:00)
         */
        const valid =
            timeFromSec >= norStartSec ||
            timeFromSec <= norEndSec;

        // if (!valid) {
        //     return {
        //         valid: false,
        //         message:
        //             "Time From is outside night shift range (" +
        //             shiftData.norStartTime + " - " +
        //             shiftData.norEndTime + ")"
        //     };
        // }
    } else {
        /**
         * ☀️ DAY SHIFT (unchanged)
         */
        if (timeFromSec < norStartSec) {
            return {
                valid: false,
                message:
                    "Time From cannot be earlier than shift start time (" +
                    shiftData.norStartTime + ")"
            };
        }
    }

    return { valid: true, message: "" };
},



        /**
         * Validate Time From does not conflict with previous jobsheet
         * @param {string} timeFrom - Proposed Time From (HH:MM:SS)
         * @param {string} previousTimeTo - Previous jobsheet's Time To (HH:MM:SS)
         * @returns {object} {valid: boolean, message: string}
         */
        validateTimeFromAgainstPrevious: function (timeFrom, previousTimeTo) {
            if (!timeFrom || !previousTimeTo) {
                return { valid: true, message: "" };
            }

            const timeFromSec = this.timeToSeconds(timeFrom);
            const previousTimeToSec = this.timeToSeconds(previousTimeTo);

            // Cannot be earlier than previous jobsheet's Time To
            if (timeFromSec < previousTimeToSec) {
                return {
                    valid: false,
                    message: "Time From cannot be earlier than the previous jobsheet's end time (" + previousTimeTo + ")"
                };
            }

            return { valid: true, message: "" };
        },

        /**
         * Validate Time To based on shift rules
         * @param {string} timeTo - Proposed Time To (HH:MM:SS)
         * @param {string} timeFrom - Time From (HH:MM:SS) for comparison
         * @param {object} shiftData - Shift master data
         * @returns {object} {valid: boolean, message: string}
         */
        validateTimeTo: function (timeTo, timeFrom, shiftData) {
    if (!timeTo || !timeFrom || !shiftData) {
        return { valid: false, message: "Invalid parameters" };
    }

    let fromSec = this.timeToSeconds(timeFrom);
    let toSec   = this.timeToSeconds(timeTo);

    /**
     * 🌙 NIGHT SHIFT / OVERNIGHT JOBSHEET
     * Example: 23:00 → 01:00
     * Treat Time To as NEXT DAY
     */
    if (toSec < fromSec) {
        toSec += 86400;
    }

    /**
     *  Zero or negative duration (same time)
     */
    if (toSec <= fromSec) {
        return {
            valid: false,
            message:
                "Time To must be after Time From (night shift spans two days)"
        };
    }

    return { valid: true, message: "" };
},


        /**
         * Get default Time From for a new jobsheet
         * @param {string} previousTimeTo - Previous jobsheet's Time To (if exists)
         * @param {object} shiftData - Shift master data
         * @returns {string} Default Time From or empty
         */
        getDefaultTimeFrom: function (previousTimeTo, shiftData) {
            if (!shiftData) return "";

            // If there's a previous jobsheet, default to its Time To
            if (previousTimeTo) {
                return previousTimeTo;
            }

            // Otherwise, default to shift start time
            return shiftData.norStartTime;
        },

        /**
         * Get default Time To (always empty by requirement)
         * @returns {string} Empty string
         */
        getDefaultTimeTo: function () {
            return "";
        },

        /**
         * Get shift boundaries
         * @param {object} shiftData - Shift master data
         * @returns {object} {startTime, endTime}
         */
        getShiftBoundaries: function (shiftData) {
            if (!shiftData) return { startTime: "", endTime: "" };

            return {
                startTime: shiftData.norStartTime,
                endTime: shiftData.norEndTime
            };
        },

        /**
         * Format break intervals for display
         * @param {array} breaks - Array of break intervals
         * @returns {string} Formatted break display string
         */
        formatBreaksForDisplay: function (breaks) {
            if (!breaks || breaks.length === 0) return "No breaks configured";

            return breaks.map(function (b) {
                return b.startTime + " - " + b.endTime;
            }).join(", ");
        }
    };
});
