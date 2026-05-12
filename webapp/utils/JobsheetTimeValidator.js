sap.ui.define([
    "sap/m/MessageBox",
    "sap/m/MessageToast"
], function (MessageBox, MessageToast) {
    "use strict";

    return {
        /**
         * Convert HH:MM:SS to seconds since midnight
         * @param {string} timeStr - Time in HH:MM:SS format
         * @returns {number} Seconds since midnight or 0 if invalid
         */
        timeToSeconds: function (timeStr) {
            if (!timeStr) return 0;

            const parts = String(timeStr).split(":");
            const hours = parseInt(parts[0], 10) || 0;
            const minutes = parseInt(parts[1], 10) || 0;
            const seconds = parseInt(parts[2], 10) || 0;

            return hours * 3600 + minutes * 60 + seconds;
        },

        /**
         * Convert seconds to HH:MM:SS format
         * @param {number} seconds - Seconds since midnight
         * @returns {string} Time in HH:MM:SS format
         */
        secondsToTime: function (seconds) {
            // Handle negative seconds (shouldn't happen, but safety check)
            if (seconds < 0) seconds = 0;
            
            // Handle values over 24 hours (for overnight calculations)
            seconds = seconds % 86400;
            
            const hrs = Math.floor(seconds / 3600);
            const mins = Math.floor((seconds % 3600) / 60);
            const secs = seconds % 60;

            return (hrs < 10 ? "0" : "") + hrs + ":" +
                (mins < 10 ? "0" : "") + mins + ":" +
                (secs < 10 ? "0" : "") + secs;
        },

        /**
         * Calculate duration in decimal hours between two times
         * Handles overnight periods correctly
         * @param {string} timeFrom - Start time (HH:MM:SS)
         * @param {string} timeTo - End time (HH:MM:SS)
         * @returns {number} Duration in decimal hours
         */
        calculateDurationHours: function (timeFrom, timeTo) {
            if (!timeFrom || !timeTo) return 0;

            const fromSec = this.timeToSeconds(timeFrom);
            const toSec = this.timeToSeconds(timeTo);

            let durationSec;

            //  HANDLE OVERNIGHT CALCULATION
            if (toSec < fromSec) {
                // Overnight: add 24 hours (86400 seconds) to timeTo
                durationSec = (toSec + 86400) - fromSec;
               
            } else {
                // Same day
                durationSec = toSec - fromSec;
            }

            if (durationSec <= 0) return 0;

            return Number((durationSec / 3600).toFixed(2));
        },

        /**
         * Check if timesheet represents an overnight shift
         * @param {object} timesheetData - Timesheet data with oTimeIn and oTimeOut
         * @returns {boolean} True if overnight shift
         */
        isOvernightShift: function(timesheetData) {
            if (!timesheetData) return false;

            const timeIn = this._extractTimeOnly(timesheetData.oTimeIn);
            const timeOut = this._extractTimeOnly(timesheetData.oTimeOut);

            if (!timeIn || !timeOut) return false;

            const timeInSec = this.timeToSeconds(timeIn);
            const timeOutSec = this.timeToSeconds(timeOut);

            return timeOutSec < timeInSec;
        },

        /**
         * Main validation method - Validates a jobsheet time entry
         * @param {object} jobsheet - Current jobsheet being edited
         * @param {string} fieldChanged - Which field was changed ('timeFrom' or 'timeTo')
         * @param {array} allJobsheets - All jobsheets in the list
         * @param {object} timesheetData - Session timesheet data with oTimeIn and oTimeOut
         * @param {object} shiftData - Shift master data with norStartTime and norEndTime
         * @returns {object} {valid: boolean, message: string, suggestion: string}
         */
        validateJobsheetTiming: function (jobsheet, fieldChanged, allJobsheets, timesheetData, shiftData) {
            // 1. Validate against Timesheet boundaries
            const timesheetValidation = this._validateAgainstTimesheet(
                jobsheet,
                fieldChanged,
                timesheetData
            );
            if (!timesheetValidation.valid) {
                return timesheetValidation;
            }

            // 2. Validate against Shift boundaries
            const shiftValidation = this._validateAgainstShift(
                jobsheet,
                fieldChanged,
                shiftData,
                timesheetData
            );
            if (!shiftValidation.valid) {
                return shiftValidation;
            }

            // 3. Validate duration is positive
            const durationValidation = this._validatePositiveDuration(jobsheet, fieldChanged);
            if (!durationValidation.valid) {
                return durationValidation;
            }

            // 4. Validate against other jobsheets for overlaps
            const overlapValidation = this._validateNoOverlaps(
                jobsheet,
                fieldChanged,
                allJobsheets
            );
            if (!overlapValidation.valid) {
                return overlapValidation;
            }

            return { valid: true, message: "", suggestion: "" };
        },

        /**
         * Validate Time From and Time To against timesheet boundaries
         *  NOW HANDLES OVERNIGHT SHIFTS
         * @private
         */
        _validateAgainstTimesheet: function (jobsheet, fieldChanged, timesheetData) {
            if (!timesheetData) {
                return { valid: true, message: "", suggestion: "" };
            }

            // Extract time-only portion if timesheet data contains date
            const timesheetTimeIn = this._extractTimeOnly(timesheetData.oTimeIn);
            const timesheetTimeOut = this._extractTimeOnly(timesheetData.oTimeOut);

            if (!timesheetTimeIn || !timesheetTimeOut) {
                console.warn(" Invalid timesheet time format, skipping validation");
                return { valid: true, message: "", suggestion: "" };
            }

            const timesheetTimeInSec = this.timeToSeconds(timesheetTimeIn);
            const timesheetTimeOutSec = this.timeToSeconds(timesheetTimeOut);

            //  DETECT OVERNIGHT SHIFT
            const isOvernightShift = timesheetTimeOutSec < timesheetTimeInSec;

            console.log("🔍 Timesheet boundaries:", {
                timeIn: timesheetTimeIn,
                timeOut: timesheetTimeOut,
                timeInSec: timesheetTimeInSec,
                timeOutSec: timesheetTimeOutSec,
                isOvernightShift: isOvernightShift
            });

            //  VALIDATION FOR TIME FROM
            if (fieldChanged === "timeFrom" && jobsheet.timeFrom) {
                const timeFromSec = this.timeToSeconds(jobsheet.timeFrom);

                console.log("  🔍 Validating Time From:", jobsheet.timeFrom, "(" + timeFromSec + "s)");

                if (isOvernightShift) {
                    //  For overnight shifts: timeFrom can be >= timeIn OR < timeOut (next day)
                    const isValidOvernightFrom = timeFromSec >= timesheetTimeInSec || timeFromSec < timesheetTimeOutSec;
                    
                    if (!isValidOvernightFrom) {
                        return {
                            valid: false,
                            message: " Jobsheet Time From is outside the shift period\n\n" +
                                "Time From entered: " + jobsheet.timeFrom + "\n" +
                                "Valid range: " + timesheetTimeIn + " or later (same day), OR before " + timesheetTimeOut + " (next day)",
                            suggestion: "Enter a time between " + timesheetTimeIn + " and 23:59:59, OR between 00:00:00 and " + timesheetTimeOut
                        };
                    }
                } else {
                    // Regular shift validation
                    console.log("    Checking against Timesheet In:", timesheetTimeIn, "(" + timesheetTimeInSec + "s)");
                    if (timeFromSec < timesheetTimeInSec) {
                        return {
                            valid: false,
                            message: " Jobsheet Time From cannot be before Timesheet Time In\n\n" +
                                "Time From entered: " + jobsheet.timeFrom + "\n" +
                                "Timesheet Time In: " + timesheetTimeIn,
                            suggestion: "Change Time From to " + timesheetTimeIn + " or later"
                        };
                    }

                    console.log("    Checking against Timesheet Out:", timesheetTimeOut, "(" + timesheetTimeOutSec + "s)");
                    if (timeFromSec > timesheetTimeOutSec) {
                        return {
                            valid: false,
                            message: " Jobsheet Time From cannot be after Timesheet Time Out\n\n" +
                                "Time From entered: " + jobsheet.timeFrom + "\n" +
                                "Timesheet Time Out: " + timesheetTimeOut,
                            suggestion: "Change Time From to " + timesheetTimeOut + " or earlier"
                        };
                    }
                }

                console.log("     Time From validation passed");
            }

            //  VALIDATION FOR TIME TO
            if (fieldChanged === "timeTo" && jobsheet.timeTo) {
                const timeToSec = this.timeToSeconds(jobsheet.timeTo);

                console.log("  🔍 Validating Time To:", jobsheet.timeTo, "(" + timeToSec + "s)");

                if (isOvernightShift) {
                    //  For overnight shifts: timeTo must be <= timeOut (next day)
                    // BUT timeTo can be > timeIn (same day) OR <= timeOut (next day)
                    
                    // Check if it's a next-day time (< timeOut)
                    const isNextDayTime = timeToSec <= timesheetTimeOutSec;
                    // Check if it's a same-day time (> timeIn)
                    const isSameDayTime = timeToSec > timesheetTimeInSec;
                    
                    if (!isNextDayTime && !isSameDayTime) {
                        // Time is in the "gap" between timeOut and timeIn (invalid range)
                        return {
                            valid: false,
                            message: " Jobsheet Time To is outside the shift period\n\n" +
                                "Time To entered: " + jobsheet.timeTo + "\n" +
                                "Valid range: After " + timesheetTimeIn + " (same day), OR before " + timesheetTimeOut + " (next day)",
                            suggestion: "Change Time To to " + timesheetTimeOut + " or earlier (next day), OR after " + timesheetTimeIn + " (same day)"
                        };
                    }
                    
                    //  Additional check: if timeTo is "next day" (< timeOut), ensure it doesn't exceed timeOut
                    if (isNextDayTime && timeToSec > timesheetTimeOutSec) {
                        return {
                            valid: false,
                            message: " Jobsheet Time To cannot be after Timesheet Time Out (next day)\n\n" +
                                "Time To entered: " + jobsheet.timeTo + "\n" +
                                "Timesheet Time Out: " + timesheetTimeOut + " (next day)",
                            suggestion: "Change Time To to " + timesheetTimeOut + " or earlier"
                        };
                    }
                } else {
                    // Regular shift validation
                    console.log("    Checking against Timesheet Out:", timesheetTimeOut, "(" + timesheetTimeOutSec + "s)");
                    if (timeToSec > timesheetTimeOutSec) {
                        return {
                            valid: false,
                            message: " Jobsheet Time To cannot be after Timesheet Time Out\n\n" +
                                "Time To entered: " + jobsheet.timeTo + "\n" +
                                "Timesheet Time Out: " + timesheetTimeOut,
                            suggestion: "Change Time To to " + timesheetTimeOut + " or earlier"
                        };
                    }
                }

                console.log("     Time To validation passed");
            }

            return { valid: true, message: "", suggestion: "" };
        },

        /**
         * Extract time-only portion from various time formats
         * Handles: "HH:MM:SS", "DD/MM/YYYY HH:MM:SS", SAP timestamps, etc.
         * @private
         */
        _extractTimeOnly: function (timeValue) {
            if (!timeValue) return "";

            const strTime = String(timeValue).trim();

            // Already in HH:MM:SS format
            if (/^\d{2}:\d{2}:\d{2}$/.test(strTime)) {
                return strTime;
            }

            // Contains date and time (DD/MM/YYYY HH:MM:SS or similar)
            if (strTime.includes(" ")) {
                const parts = strTime.split(" ");
                // Last part should be time
                const timePart = parts[parts.length - 1];
                
                // Handle format like "20:34:0" (missing leading zero in seconds)
                if (timePart.includes(":")) {
                    const timeParts = timePart.split(":");
                    if (timeParts.length === 3) {
                        const h = timeParts[0].padStart(2, "0");
                        const m = timeParts[1].padStart(2, "0");
                        const s = timeParts[2].padStart(2, "0");
                        return h + ":" + m + ":" + s;
                    } else if (timeParts.length === 2) {
                        // Add seconds if missing
                        return timePart + ":00";
                    }
                }
            }

            // ISO format or similar (YYYY-MM-DDTHH:MM:SS)
            if (strTime.includes("T")) {
                const timePart = strTime.split("T")[1];
                if (timePart) {
                    const cleanTime = timePart.split(".")[0]; // Remove milliseconds
                    if (/^\d{2}:\d{2}:\d{2}$/.test(cleanTime)) {
                        return cleanTime;
                    }
                }
            }

            // SAP OData timestamp format /Date(...)/ - extract time portion
            if (strTime.includes("/Date(")) {
                try {
                    const timestamp = parseInt(strTime.match(/\d+/)[0], 10);
                    const date = new Date(timestamp);
                    const hours = String(date.getHours()).padStart(2, "0");
                    const minutes = String(date.getMinutes()).padStart(2, "0");
                    const seconds = String(date.getSeconds()).padStart(2, "0");
                    return hours + ":" + minutes + ":" + seconds;
                } catch (e) {
                    console.error("Error parsing SAP timestamp:", e);
                    return "";
                }
            }

            // HH:MM format (add seconds)
            if (/^\d{2}:\d{2}$/.test(strTime)) {
                return strTime + ":00";
            }

            // HHMMSS format (6 digits)
            if (/^\d{6}$/.test(strTime)) {
                return strTime.substring(0, 2) + ":" +
                    strTime.substring(2, 4) + ":" +
                    strTime.substring(4, 6);
            }

            console.warn(" Unable to extract time from:", timeValue);
            return "";
        },

        /**
         * Validate Time From and Time To against shift boundaries
         * @private
         */
        _validateAgainstShift: function (jobsheet, fieldChanged, shiftData, timesheetData) {
            if (!shiftData) {
                return { valid: true, message: "", suggestion: "" };
            }

            const shiftStartTime = shiftData.norStartTime;
            const shiftStartSec = this.timeToSeconds(shiftStartTime);

            // Extract timesheet time out for Time To validation 
            const timesheetTimeOut = this._extractTimeOnly(timesheetData.oTimeOut);
            const timesheetTimeOutSec = this.timeToSeconds(timesheetTimeOut);

            //  VALIDATION FOR TIME FROM - Must be >= Shift Start Time
            if (fieldChanged === "timeFrom" && jobsheet.timeFrom) {
                const timeFromSec = this.timeToSeconds(jobsheet.timeFrom);

                //  RULE: Time From cannot be BEFORE Shift Start
                if (timeFromSec < shiftStartSec) {
                    return {
                        valid: false,
                        message: " Jobsheet Time From cannot be before Shift Start Time\n\n" +
                            "Time From entered: " + jobsheet.timeFrom + "\n" +
                            "Shift Start Time: " + shiftStartTime,
                        suggestion: "Change Time From to " + shiftStartTime + " or later"
                    };
                }
            }

            //  VALIDATION FOR TIME TO - Can be any time until Timesheet Time Out
            if (fieldChanged === "timeTo" && jobsheet.timeTo && timesheetTimeOut) {
                const timeToSec = this.timeToSeconds(jobsheet.timeTo);

                //  Check if overnight shift
                const isOvernightShift = timesheetTimeOutSec < shiftStartSec;

                if (!isOvernightShift) {
                    // Regular shift: Time To cannot be after Timesheet Time Out
                    if (timeToSec > timesheetTimeOutSec) {
                        return {
                            valid: false,
                            message: " Jobsheet Time To cannot be after Timesheet Time Out\n\n" +
                                "Time To entered: " + jobsheet.timeTo + "\n" +
                                "Timesheet Time Out: " + timesheetTimeOut,
                            suggestion: "Change Time To to " + timesheetTimeOut + " or earlier"
                        };
                    }
                }
                // For overnight shifts, validation is handled in _validateAgainstTimesheet
            }

            return { valid: true, message: "", suggestion: "" };
        },

        /**
         * Advanced overlap detection - allows gaps, prevents overlaps
         *  UPDATED: Handles overnight jobsheets
         *  Excludes reversed jobsheet pairs from overlap detection
         * @private
         */
        _validateNoOverlaps: function (jobsheet, fieldChanged, allJobsheets) {
            if (!jobsheet.timeFrom || !jobsheet.timeTo) {
                return { valid: true, message: "", suggestion: "" };
            }

            const currentFromSec = this.timeToSeconds(jobsheet.timeFrom);
            let currentToSec = this.timeToSeconds(jobsheet.timeTo);

            //  DETECT OVERNIGHT JOBSHEET
            const isOvernightJobsheet = currentToSec < currentFromSec;
            if (isOvernightJobsheet) {
                currentToSec += 86400; // Add 24 hours for comparison
                console.log("🌙 Current jobsheet is overnight, adjusted toSec:", currentToSec);
            }

            console.log("🔍 Overlap Check - Current Jobsheet:", {
                no: jobsheet.jobsheetNo,
                from: jobsheet.timeFrom,
                to: jobsheet.timeTo,
                fromSec: currentFromSec,
                toSec: currentToSec,
                isOvernight: isOvernightJobsheet
            });

            //  Get list of reversed jobsheet numbers to exclude from overlap check
            const reversedPairs = this._findReversedPairs(allJobsheets);
            console.log(" Reversed pairs to exclude from overlap check:", reversedPairs);

            // Collect all overlapping jobsheets
            const overlaps = [];

            for (let i = 0; i < allJobsheets.length; i++) {
                const other = allJobsheets[i];

                // Skip self comparison
                if (other.jobsheetNo === jobsheet.jobsheetNo) {
                    continue;
                }

                //  Skip reversed jobsheets - they don't block time slots
                if (reversedPairs.includes(other.uniqueJobsheetNo)) {
                    console.log("  ⏭️ Skipping reversed jobsheet #" + other.jobsheetNo + " (" + other.uniqueJobsheetNo + ")");
                    continue;
                }

                // Skip incomplete entries
                if (!other.timeFrom || !other.timeTo) {
                    continue;
                }

                const otherFromSec = this.timeToSeconds(other.timeFrom);
                let otherToSec = this.timeToSeconds(other.timeTo);

                //  DETECT OVERNIGHT OTHER JOBSHEET
                const isOtherOvernight = otherToSec < otherFromSec;
                if (isOtherOvernight) {
                    otherToSec += 86400;
                    console.log("  🌙 Other jobsheet #" + other.jobsheetNo + " is overnight");
                }

                console.log("  📊 Comparing with Jobsheet #" + other.jobsheetNo + ":", {
                    from: other.timeFrom,
                    to: other.timeTo,
                    fromSec: otherFromSec,
                    toSec: otherToSec,
                    status: other.status,
                    isOvernight: isOtherOvernight
                });

                //  ADVANCED OVERLAP DETECTION FOR OVERNIGHT SHIFTS
                let hasOverlap = false;

                if (isOvernightJobsheet && isOtherOvernight) {
                    // Both overnight: standard overlap check
                    hasOverlap = currentFromSec < otherToSec && currentToSec > otherFromSec;
                } else if (isOvernightJobsheet && !isOtherOvernight) {
                    // Current is overnight, other is not
                    // Other can overlap if it's in the first part (before midnight) of current
                    hasOverlap = otherFromSec < 86400 && otherToSec > currentFromSec;
                    // Or if current extends into next day and overlaps with other
                    if (!hasOverlap && currentToSec > 86400) {
                        const currentNextDayStart = 0;
                        const currentNextDayEnd = currentToSec - 86400;
                        hasOverlap = otherFromSec < currentNextDayEnd && otherToSec > currentNextDayStart;
                    }
                } else if (!isOvernightJobsheet && isOtherOvernight) {
                    // Other is overnight, current is not
                    // Current can overlap with first part of other (before midnight)
                    hasOverlap = currentFromSec < 86400 && currentToSec > otherFromSec;
                    // Or current can overlap with second part of other (after midnight)
                    if (!hasOverlap && otherToSec > 86400) {
                        const otherNextDayStart = 0;
                        const otherNextDayEnd = otherToSec - 86400;
                        hasOverlap = currentFromSec < otherNextDayEnd && currentToSec > otherNextDayStart;
                    }
                } else {
                    // Neither overnight: standard check
                    hasOverlap = currentFromSec < otherToSec && currentToSec > otherFromSec;
                }

                if (hasOverlap) {
                    // Calculate overlap details
                    const overlapStart = Math.max(currentFromSec, otherFromSec);
                    const overlapEnd = Math.min(currentToSec, otherToSec);
                    const overlapDuration = (overlapEnd - overlapStart) / 3600;

                    console.log("   OVERLAP DETECTED with Jobsheet #" + other.jobsheetNo);
                    console.log("    Overlap period:", this.secondsToTime(overlapStart), "-", this.secondsToTime(overlapEnd));
                    console.log("    Overlap duration:", overlapDuration.toFixed(2), "hours");

                    overlaps.push({
                        jobsheetNo: other.jobsheetNo,
                        timeFrom: other.timeFrom,
                        timeTo: other.timeTo,
                        overlapStart: this.secondsToTime(overlapStart),
                        overlapEnd: this.secondsToTime(overlapEnd),
                        overlapDuration: overlapDuration.toFixed(2),
                        status: other.status
                    });
                } else {
                    console.log("   No overlap with Jobsheet #" + other.jobsheetNo);
                }
            }

            // If overlaps found, return detailed error
            if (overlaps.length > 0) {
                let errorMessage = " TIME OVERLAP DETECTED!\n\n";
                errorMessage += "Your proposed time: " + jobsheet.timeFrom + " - " + jobsheet.timeTo + "\n\n";
                errorMessage += "Conflicts with:\n";

                overlaps.forEach(function (overlap, index) {
                    errorMessage += "\n" + (index + 1) + ". Jobsheet #" + overlap.jobsheetNo;
                    if (overlap.status) {
                        errorMessage += " (" + overlap.status + ")";
                    }
                    errorMessage += "\n   Time: " + overlap.timeFrom + " - " + overlap.timeTo + "\n";
                    errorMessage += "   Overlap: " + overlap.overlapStart + " - " + overlap.overlapEnd;
                    errorMessage += " (" + overlap.overlapDuration + " hrs)\n";
                });

                // Get available time slots for suggestion
                const availableSlots = this.getAvailableTimeSlots(allJobsheets, {
                    oTimeIn: jobsheet.timeFrom,
                    oTimeOut: jobsheet.timeTo
                });

                let suggestion = "Adjust your times to avoid overlap.";
                if (availableSlots.length > 0) {
                    suggestion = "Available time slots:\n";
                    availableSlots.forEach(function (slot, idx) {
                        suggestion += "  " + (idx + 1) + ". " + slot.from + " - " + slot.to;
                        suggestion += " (" + slot.durationHours.toFixed(2) + " hrs)\n";
                    });
                }

                return {
                    valid: false,
                    message: errorMessage,
                    suggestion: suggestion
                };
            }

            console.log(" No overlaps detected - Jobsheet time is valid");
            return { valid: true, message: "", suggestion: "" };
        },

        /**
         * Find reversed jobsheet pairs (Reversal Approve/Reversed status)
         * Returns array of jobsheet numbers that should be excluded from overlap detection
         * @private
         */
        _findReversedPairs: function (jobsheets) {
            var reversedJobsheetNos = [];

            // Step 1: Find all Reversal Approve and Reversed entries
            var reversalEntries = jobsheets.filter(function (js) {
                var status = (js.status || "").toLowerCase();
                return status === "reversed" ||
                    status === "reversal approve" ||
                    status === "revapprove";
            });

            console.log("🔍 [Overlap Check] Found " + reversalEntries.length + " reversal entries");

            // Step 2: For each reversal entry, find matching pair with same time
            for (var i = 0; i < reversalEntries.length; i++) {
                var reversal = reversalEntries[i];

                // Add the reversal entry itself
                if (reversal.uniqueJobsheetNo) {
                    reversedJobsheetNos.push(reversal.uniqueJobsheetNo);
                }

                // Find matching entry with same timeFrom and timeTo
                var matchingEntry = jobsheets.find(function (js) {
                    return js.uniqueJobsheetNo !== reversal.uniqueJobsheetNo &&
                        js.timeFrom === reversal.timeFrom &&
                        js.timeTo === reversal.timeTo;
                });

                if (matchingEntry) {
                    console.log(" [Overlap Check] Found matching pair:", {
                        reversal: reversal.uniqueJobsheetNo + " (" + reversal.status + ")",
                        match: matchingEntry.uniqueJobsheetNo + " (" + matchingEntry.status + ")",
                        time: reversal.timeFrom + " - " + reversal.timeTo,
                        duration: reversal.duration
                    });

                    if (matchingEntry.uniqueJobsheetNo) {
                        reversedJobsheetNos.push(matchingEntry.uniqueJobsheetNo);
                    }
                }
            }

            // Remove duplicates
            reversedJobsheetNos = reversedJobsheetNos.filter(function (value, index, self) {
                return self.indexOf(value) === index;
            });

            console.log(" [Overlap Check] Reversed jobsheets to exclude from overlap detection:", reversedJobsheetNos);

            return reversedJobsheetNos;
        },

        /**
         * Validate that Time To is after Time From
         *  NOW HANDLES OVERNIGHT JOBSHEETS
         * @private
         */
        _validatePositiveDuration: function (jobsheet, fieldChanged) {
            if (!jobsheet.timeFrom || !jobsheet.timeTo) {
                return { valid: true, message: "", suggestion: "" };
            }

            const fromSec = this.timeToSeconds(jobsheet.timeFrom);
            const toSec = this.timeToSeconds(jobsheet.timeTo);

            //  HANDLE OVERNIGHT DURATION
            // If timeTo < timeFrom, it means we crossed midnight
            const isOvernightJobsheet = toSec < fromSec;

            if (isOvernightJobsheet) {
                // Valid overnight period (e.g., 23:00 to 02:00)
                console.log(" Overnight jobsheet detected:", jobsheet.timeFrom, "→", jobsheet.timeTo);
                return { valid: true, message: "", suggestion: "" };
            }

            // Regular same-day validation
            if (toSec <= fromSec) {
                return {
                    valid: false,
                    message: " TIME LOGIC ERROR!\n\n" +
                        "Time To (" + jobsheet.timeTo + ") must be after Time From (" + jobsheet.timeFrom + ")\n\n" +
                        "For overnight shifts, Time To should be an earlier clock time (e.g., 19:00 → 01:00)",
                    suggestion: "Ensure Time To is greater than Time From, OR enter a time before the shift end time for overnight shifts"
                };
            }

            return { valid: true, message: "", suggestion: "" };
        },

        /**
         * Get list of available time slots based on existing jobsheets
         * @param {array} jobsheets - All jobsheets
         * @param {object} timesheetData - Timesheet boundaries
         * @param {object} shiftData - Shift boundaries (optional)
         * @returns {array} Array of available slots {from, to, durationHours}
         */
        getAvailableTimeSlots: function (jobsheets, timesheetData, shiftData) {
            const slots = [];

            if (!timesheetData) return slots;

            const timeInSec = this.timeToSeconds(timesheetData.oTimeIn);
            const timeOutSec = this.timeToSeconds(timesheetData.oTimeOut);

            // Filter and sort jobsheets by Time From
            const sortedJobsheets = jobsheets
                .filter(js => js.timeFrom && js.timeTo)
                .sort((a, b) => {
                    return this.timeToSeconds(a.timeFrom) - this.timeToSeconds(b.timeFrom);
                });

            console.log("📊 Finding available slots between", timesheetData.oTimeIn, "-", timesheetData.oTimeOut);
            console.log(" Sorted jobsheets:", sortedJobsheets.length);

            let currentTime = timeInSec;

            for (let i = 0; i < sortedJobsheets.length; i++) {
                const js = sortedJobsheets[i];
                const jsFromSec = this.timeToSeconds(js.timeFrom);
                let jsToSec = this.timeToSeconds(js.timeTo);

                // Handle overnight jobsheet
                if (jsToSec < jsFromSec) {
                    jsToSec += 86400;
                }

                console.log("  Jobsheet #" + js.jobsheetNo + ":", js.timeFrom, "-", js.timeTo);

                // Gap before this jobsheet
                if (currentTime < jsFromSec) {
                    const gap = {
                        from: this.secondsToTime(currentTime),
                        to: this.secondsToTime(jsFromSec),
                        durationHours: Number(((jsFromSec - currentTime) / 3600).toFixed(2))
                    };
                    slots.push(gap);
                    console.log("   Gap found:", gap.from, "-", gap.to, "(" + gap.durationHours + " hrs)");
                }

                currentTime = Math.max(currentTime, jsToSec);
            }

            // Gap after last jobsheet
            if (currentTime < timeOutSec) {
                const gap = {
                    from: this.secondsToTime(currentTime),
                    to: this.secondsToTime(timeOutSec),
                    durationHours: Number(((timeOutSec - currentTime) / 3600).toFixed(2))
                };
                slots.push(gap);
                console.log("   Final gap found:", gap.from, "-", gap.to, "(" + gap.durationHours + " hrs)");
            }

            console.log("📊 Total available slots:", slots.length);
            return slots;
        },

        /**
         * Get default Time From for a new jobsheet
         *  FIXED: Uses the LAST jobsheet in the array (by jobsheetNo), not by time value
         * @param {array} jobsheets - All jobsheets
         * @param {object} timesheetData - Timesheet data
         * @param {object} shiftData - Shift data
         * @returns {string} Default Time From in HH:MM:SS format
         */
        getDefaultTimeFrom: function (jobsheets, timesheetData, shiftData) {
            // If there are existing jobsheets, use the LAST one's Time To
            if (jobsheets && jobsheets.length > 0) {
                const validJobsheets = jobsheets.filter(js => js.timeFrom && js.timeTo);

                if (validJobsheets.length > 0) {
                    //  KEY FIX: Sort by jobsheetNo to get chronological order, not by time value
                    // This ensures we always use the most recently added jobsheet
                    const sortedBySequence = validJobsheets.sort((a, b) => {
                        return (b.jobsheetNo || 0) - (a.jobsheetNo || 0);
                    });

                    const lastJobsheet = sortedBySequence[0];
                    const lastTimeTo = lastJobsheet.timeTo;
                    
                    //  Always return the last jobsheet's Time To, even if it's 00:00:00
                    // 00:00:00 is a valid continuation point for overnight shifts
                    console.log("🕒 Using last jobsheet (#" + lastJobsheet.jobsheetNo + ") end time as default:", lastTimeTo);
                    return lastTimeTo;
                }
            }

            // Fallback to shift start time
            if (shiftData && shiftData.norStartTime) {
                console.log("🕒 Using shift start time as default:", shiftData.norStartTime);
                return shiftData.norStartTime;
            }

            // Fallback to timesheet Time In
            if (timesheetData && timesheetData.oTimeIn) {
                const extractedTime = this._extractTimeOnly(timesheetData.oTimeIn);
                if (extractedTime) {
                    console.log("🕒 Using timesheet time in as default:", extractedTime);
                    return extractedTime;
                }
            }

            // Final fallback
            console.log("🕒 Using hardcoded fallback: 07:30:00");
            return "07:30:00";
        },

        /**
         * Auto-adjust cascading jobsheet times - REMOVED
         * This function is kept for backward compatibility
         * @param {array} jobsheets - All jobsheets
         * @param {number} changedJobsheetNo - Which jobsheet was changed
         * @returns {array} Unchanged jobsheets
         */
        applyCascadingAdjustments: function (jobsheets, changedJobsheetNo) {
            console.log("ℹ️ Cascading adjustments disabled - non-sequential jobsheets allowed");
            return jobsheets;
        },

        /**
         * Get a formatted summary of all jobsheet times
         * @param {array} jobsheets - All jobsheets
         * @returns {string} Formatted summary
         */
        getTimeSummary: function (jobsheets) {
            if (!jobsheets || jobsheets.length === 0) {
                return "No jobsheets allocated";
            }

            // Sort by time from for display
            const sortedJobsheets = [...jobsheets]
                .filter(js => js.timeFrom && js.timeTo)
                .sort((a, b) => {
                    return this.timeToSeconds(a.timeFrom) - this.timeToSeconds(b.timeFrom);
                });

            let summary = "Jobsheet Timeline (Chronological Order):\n\n";
            let totalDuration = 0;

            sortedJobsheets.forEach(function (js, idx) {
                const duration = this.calculateDurationHours(js.timeFrom, js.timeTo);
                totalDuration += duration;
                summary += (idx + 1) + ". Jobsheet #" + js.jobsheetNo + ": ";
                summary += js.timeFrom + " - " + js.timeTo + " (" + duration.toFixed(2) + "h)";
                if (this.timeToSeconds(js.timeTo) < this.timeToSeconds(js.timeFrom)) {
                    summary += " [OVERNIGHT]";
                }
                summary += "\n";
            }, this);

            summary += "\nTotal Duration: " + totalDuration.toFixed(2) + " hours";

            // Add gap analysis
            const gaps = this.getAvailableTimeSlots(jobsheets, {
                oTimeIn: sortedJobsheets[0]?.timeFrom || "07:30:00",
                oTimeOut: sortedJobsheets[sortedJobsheets.length - 1]?.timeTo || "16:30:00"
            });

            if (gaps.length > 0) {
                summary += "\n\nAvailable Gaps: " + gaps.length;
                gaps.forEach(function (gap, idx) {
                    summary += "\n  " + (idx + 1) + ". " + gap.from + " - " + gap.to;
                    summary += " (" + gap.durationHours.toFixed(2) + "h)";
                });
            }

            return summary;
        },

        /**
         * Extract time-only portion for timesheet data (handles malformed SAP times)
         * @private
         */
        _extractTimeOnlytimesheet: function (timeValue) {
            if (!timeValue) return "";

            const strTime = String(timeValue).trim();

            // Case 1: Contains date + time (SAP format)
            if (strTime.includes(" ")) {
                const parts = strTime.split(" ");
                let timePart = parts[parts.length - 1]; // e.g. 20:34:0

                const t = timePart.split(":");
                if (t.length === 3) {
                    const h = t[0].padStart(2, "0");
                    const m = t[1].padStart(2, "0");
                    const s = t[2].padStart(2, "0");
                    return h + ":" + m + ":" + s;
                }
            }

            // Case 2: Already HH:MM:SS
            if (/^\d{2}:\d{2}:\d{2}$/.test(strTime)) {
                return strTime;
            }

            // Case 3: HH:MM → add seconds
            if (/^\d{2}:\d{2}$/.test(strTime)) {
                return strTime + ":00";
            }

            console.warn(" Unable to extract time from:", timeValue);
            return "";
        }
    };
});