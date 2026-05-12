sap.ui.define([
    "sap/m/MessageBox",
    "sap/m/MessageToast",
    "kuokjobsheet/utils/ShiftMasterValidator",
    "kuokjobsheet/model/api"
], function (MessageBox, MessageToast, ShiftMasterValidator, API) {
    "use strict";

    const BASIC_USER = API.USER_NAME;
    const BASIC_PASS = API.PASSWORD;
    const PROXY_BASE = API.BASE_URL;
    const WORKFLOW_BASE = API.WF_BASE;

    return {
        /**
         * Save jobsheets - only Draft and Returned records
         */
        saveJobsheets: async function (controller) {

             if (this._isSaving) {
        MessageToast.show("Save already in progress, please wait...");
        return false;
    }
    this._isSaving = true;
            const oModel = controller.getView().getModel();
            const allJobsheets = oModel.getProperty("/tempJobsheets") || [];
            const employee = oModel.getProperty("/selectedTimesheet");
            const availableHours = oModel.getProperty("/availableHours");
            const companyCode = employee.companyCode || oModel.getProperty("/selectedCompany") || "1000";
            const departmentCode = employee.departmentCode || oModel.getProperty("/selectedDepartment") || "DPT-IT";

            // Extract email and role from URL
            const urlParams = new URLSearchParams(window.location.search);
            const emailFromUrl = urlParams.get('email') || "";
            const roleFromUrl = urlParams.get('role') || "";
            const decodedEmail = decodeURIComponent(emailFromUrl);
            const decodedRole = decodeURIComponent(roleFromUrl);

            console.log("📧 Email from URL (Save):", decodedEmail);
            console.log("👤 Role from URL (Save):", decodedRole);

            // Filter only editable records (Draft or Returned)
            const editableJobsheets = allJobsheets.filter(js =>
                !js.status || js.status === "" || js.status === "Draft" || js.status === "Returned"
            );

            if (editableJobsheets.length === 0) {
                MessageToast.show("No editable jobsheets to save");
                 this._isSaving = false; 
                return false;
            }

            // Validate only editable records
            if (!this._validateEditableJobsheets(editableJobsheets, controller)) {
                 this._isSaving = false;
                return false;
            }

            try {
                const token = await this._getAccessToken();

                for (let i = 0; i < editableJobsheets.length; i++) {
                    let js = editableJobsheets[i];

                    // Generate jobsheet number if not exists
                    if (!js.uniqueJobsheetNo && !js.workflowInstanceId) {
                        // Brand new jobsheet — safe to generate new number
                        js.uniqueJobsheetNo = await this._generateJobsheetNoFromBackend(
                            employee.employeeNo,
                            companyCode
                        );
                    } else if (!js.uniqueJobsheetNo && js.workflowInstanceId) {
                        // Workflow exists but jobs_no was lost from model
                        // Recover original jobs_no from DB — NEVER generate new number for existing workflow
                        try {
                            const sRecoverUrl = PROXY_BASE + API.JOBSHEET_DATA +
                                "?$filter=workflowid eq '" + js.workflowInstanceId +
                                "' and emp_no eq '" + employee.employeeNo + "'";
                            const oRecoverRes = await fetch(sRecoverUrl, {
                                headers: {
                                    "Authorization": "Basic " + btoa(BASIC_USER + ":" + BASIC_PASS),
                                    "Accept": "application/json"
                                }
                            });
                            const oRecoverData = await oRecoverRes.json();
                            const aRecoverResults = oRecoverData?.d?.results || [];
                            if (aRecoverResults.length > 0) {
                                js.uniqueJobsheetNo = aRecoverResults[0].jobs_no;
                                console.log("Recovered jobs_no from DB for workflow " + js.workflowInstanceId + ": " + js.uniqueJobsheetNo);
                            } else {
                                // No record found in DB yet — safe to generate new
                                js.uniqueJobsheetNo = await this._generateJobsheetNoFromBackend(
                                    employee.employeeNo,
                                    companyCode
                                );
                            }
                        } catch (oRecoverErr) {
                            console.error("Failed to recover jobs_no from DB:", oRecoverErr);
                            js.uniqueJobsheetNo = await this._generateJobsheetNoFromBackend(
                                employee.employeeNo,
                                companyCode
                            );
                        }
                    }
                    // If both uniqueJobsheetNo and workflowInstanceId exist → nothing to do

                    const ctx = {
                        employeeName: employee.employeeName,
                        employeeNo: employee.employeeNo,
                        clockDate: employee.clockDate,
                        availableHours: availableHours,
                        companyCode: companyCode,
                        departmentCode: departmentCode,
                        departmentName: employee.departmentName || "",
                        companyName: employee.companyName || "",
                        day: employee.day,
                        publicHoliday: employee.publicHoliday
                    };

                    // Create or update workflow
                    if (!js.workflowInstanceId) {
                        const wfResp = await this._callWorkflowAPI(token, js, ctx, controller, decodedEmail, decodedRole);
                        if (wfResp && wfResp.id) {
                            js.workflowInstanceId = wfResp.id;
                        }
                        js.status = "Draft";
                   } else {
    // Wait for task to reach READY before patching
    let taskId = null;
    let taskReady = false;

    for (let readyCheck = 1; readyCheck <= 50; readyCheck++) {
        try {
            const fullTask = await this._getLastTask(token, js.workflowInstanceId);
            if (fullTask && fullTask.id && fullTask.status === "READY") {
                taskId = fullTask.id;
                taskReady = true;
                console.log(` Save: Task READY for Jobsheet #${js.jobsheetNo}: ${taskId}`);
                break;
            }
            console.warn(` Save READY check ${readyCheck}/50: status = ${fullTask?.status || "none"}`);
        } catch (e) {
            console.error(` Save READY check ${readyCheck}/50 error:`, e.message);
        }
        await new Promise(resolve => setTimeout(resolve, 1000));
    }

    if (!taskReady) {
        throw new Error("Workflow task not ready for Jobsheet #" + js.jobsheetNo + ". Please try again.");
    }

    js.taskInstanceId = taskId;

    console.log(js.status);

    let existingWorkflowLogs = [];

                        if (js.status === "Returned") {
                            let existingWorkflowData = null;
                            try {
                                existingWorkflowData = await this._fetchJobsheetWorkflow(js.workflowInstanceId, "Returned");
                                console.log(" Existing workflow data retrieved:", existingWorkflowData?.workflowLogs);
                            } catch (error) {
                                console.error(" Failed to fetch existing workflow data:", error.message);
                            }

                            if (existingWorkflowData && existingWorkflowData?.workflowLogs) {
                                existingWorkflowData?.workflowLogs?.forEach((ele) => {
                                    existingWorkflowLogs.push({
                                        date_1: ele.date_1,
                                        comment: ele.comment,
                                        status_1: ele.status_2,
                                        email: ele.email
                                    });
                                });
                            }
                        }

                        await this._patchTask(token, taskId, "Draft", "1", js, ctx, existingWorkflowLogs, controller, decodedEmail, decodedRole);
                        js.status = "Draft";
                    }

                    // Update the record in main array
                    const mainIndex = allJobsheets.findIndex(item => item.jobsheetNo === js.jobsheetNo);
                    if (mainIndex >= 0) {
                        allJobsheets[mainIndex] = js;
                    }
                }

                //  Verify all workflows are ready before enabling submit
                console.log("Verifying all workflows are ready for submission...");
                const allWorkflowsReady = await this._verifyWorkflowsReady(token, editableJobsheets);

                oModel.setProperty("/tempJobsheets", allJobsheets);
                oModel.refresh(true);

                oModel.setProperty("/isSaved", true);

                //  CALL TIMESHEET ALLOCATION API ONCE after all jobsheets are saved
                try {
                    const totalUsed = Number(oModel.getProperty("/totalHoursUsed")) || 0;
                    const available = Number(oModel.getProperty("/availableHours")) || 0;
                    await this._callTimesheetAllocationAPI(employee, totalUsed, available);
                } catch (allocErr) {
                    // Non-blocking — log but don't fail the save
                    console.error(" Timesheet allocation API error (non-blocking):", allocErr);
                }

                if (allWorkflowsReady) {
                    oModel.setProperty("/submitEnabled", true);
                    console.log(" All workflows verified - Submit button enabled");
                    MessageBox.success("Jobsheets saved successfully and ready for submission.");
                } else {
                    oModel.setProperty("/submitEnabled", false);
                    console.warn(" Some workflows not ready - Submit button disabled");
                    MessageBox.warning(
                        "Jobsheets saved, but workflow tasks are still being created.\n\n" +
                        "Please wait a few seconds before submitting.",
                        { title: "Save Successful" }
                    );
                }

                return true;

            } catch (err) {
    console.error("Save error:", err);
    MessageBox.error("Failed to save jobsheets.\n" + err.message);
    return false;
} finally {
    this._isSaving = false;  // ← add this line
}
        },

        _verifyWorkflowsReady: async function (token, jobsheets) {
    console.log("Verifying workflow readiness for", jobsheets.length, "jobsheets...");

    const MAX_VERIFICATION_RETRIES = 50;
    const VERIFICATION_DELAY = 1000;

    for (let i = 0; i < jobsheets.length; i++) {
        const js = jobsheets[i];

        if (!js.workflowInstanceId) {
            console.warn(` Jobsheet #${js.jobsheetNo} has no workflow ID`);
            return false;
        }

        let taskFound = false;

        for (let attempt = 1; attempt <= MAX_VERIFICATION_RETRIES; attempt++) {
            try {
                const task = await this._getLastTask(token, js.workflowInstanceId);

                if (task && task.id && task.status === "READY") {
                    console.log(` Jobsheet #${js.jobsheetNo} - Task READY: ${task.id}`);
                    taskFound = true;
                    break;
                } else {
                    console.warn(` Attempt ${attempt}/${MAX_VERIFICATION_RETRIES} - Task status: ${task?.status || "none"} for Jobsheet #${js.jobsheetNo}`);
                }
            } catch (error) {
                console.error(` Attempt ${attempt}/${MAX_VERIFICATION_RETRIES} - Error verifying Jobsheet #${js.jobsheetNo}:`, error.message);
            }

            if (attempt < MAX_VERIFICATION_RETRIES && !taskFound) {
                console.log(`⏳ Waiting ${VERIFICATION_DELAY}ms before retry...`);
                await new Promise(resolve => setTimeout(resolve, VERIFICATION_DELAY));
            }
        }

        if (!taskFound) {
            console.error(` Workflow verification failed for Jobsheet #${js.jobsheetNo} after ${MAX_VERIFICATION_RETRIES} attempts`);
            return false;
        }
    }

    console.log(" All workflows verified and ready for submission");
    return true;
},

        /**
         * Submit jobsheets - only Draft and Returned records
         */
        submitJobsheets: async function (controller) {
            const oModel = controller.getView().getModel();
            const isSaved = oModel.getProperty("/isSaved");

            if (!isSaved) {
                MessageBox.warning("Please save the jobsheets first before submitting.");
                return false;
            }

            const allJobsheets = oModel.getProperty("/tempJobsheets") || [];
            const employee = oModel.getProperty("/selectedTimesheet");

            const editableJobsheets = allJobsheets.filter(js =>
                !js.status || js.status === "" || js.status === "Draft" || js.status === "Returned"
            );

            if (editableJobsheets.length === 0) {
                MessageToast.show("No editable jobsheets to submit");
                return false;
            }

            return new Promise((resolve) => {
                MessageBox.confirm("Submit selected jobsheets?", {
                    onClose: async (action) => {
                        if (action !== "OK") {
                            resolve(false);
                            return;
                        }

                        try {
                            console.log("Determining approver for jobsheets...");

                            for (let i = 0; i < editableJobsheets.length; i++) {
                                let js = editableJobsheets[i];

                                const approverInfo = await this._determineApprover(
                                    employee.employeeNo,
                                    employee.companyCode || oModel.getProperty("/selectedCompany") || "1000",
                                    js
                                );

                                const primaryEmail = approverInfo?.JsapproverEmail?.trim();
                                const secondaryEmail = approverInfo?.JsapproverEmailSec?.trim();
                                const primaryName = approverInfo?.JsapproverName?.trim();
                                const secondaryName = approverInfo?.JsapproverNameSec?.trim();
                                const primarySap = approverInfo?.JsapproverSap?.trim();

                                if (!primaryEmail && !secondaryEmail) {
                                    const sAssignmentLabel = js.projectType === 0
                                        ? "Project No: " + (js.project || "N/A")
                                        : "Work Order: " + (js.workOrderNo || "N/A");

                                    const sReason = approverInfo?.Reason
                                        ? approverInfo.Reason
                                        : "No approver has been configured for this assignment. Please contact your administrator.";

                                    const sErrorMessage =
                                        "Unable to determine approver for the following jobsheet:\n\n" +
                                        "Jobsheet #" + js.jobsheetNo + " — " + sAssignmentLabel + "\n\n" +
                                        "Reason: " + sReason;

                                    MessageBox.error(sErrorMessage, {
                                        title: "Approver Not Found",
                                        styleClass: "sapUiSizeCompact"
                                    });
                                    resolve(false);
                                    return;
                                }

                                js.approverName = "";
                                js.approverEmail = "";
                                js.approverSap = "";

                                if (primaryEmail) {
                                    js.approverEmail = primaryEmail;
                                    js.approverName = primaryName || primarySap || "";
                                    js.approverSap = primarySap || "";
                                }

                                if (secondaryEmail) {
                                    if (js.approverEmail) {
                                        js.approverEmail += ", " + secondaryEmail;
                                        if (secondaryName) {
                                            js.approverName += ", " + secondaryName;
                                        }
                                    } else {
                                        js.approverEmail = secondaryEmail;
                                        js.approverName = secondaryName || "";
                                    }
                                }

                                console.log(" Approver determined:", {
                                    name: js.approverName,
                                    email: js.approverEmail,
                                    sap: js.approverSap
                                });
                            }

                            const token = await this._getAccessToken();

                            const urlParams = new URLSearchParams(window.location.search);
                            const emailFromUrl = urlParams.get('email') || "";
                            const roleFromUrl = urlParams.get('role') || "";
                            const decodedEmail = decodeURIComponent(emailFromUrl);
                            const decodedRole = decodeURIComponent(roleFromUrl);

                            console.log("📧 Email from URL (Submit):", decodedEmail);
                            console.log("👤 Role from URL (Submit):", decodedRole);

                            const finalSubmissionData = [];

                            for (let i = 0; i < editableJobsheets.length; i++) {
                                let js = editableJobsheets[i];

                                if (!js.workflowInstanceId) {
                                    console.warn(" Skipping jobsheet without workflow instance ID");
                                    continue;
                                }

                                // Safety check — recover jobs_no from DB if lost
                                if (!js.uniqueJobsheetNo && js.workflowInstanceId) {
                                    try {
                                        const sRecoverUrl = PROXY_BASE + API.JOBSHEET_DATA +
                                            "?$filter=workflowid eq '" + js.workflowInstanceId +
                                            "' and emp_no eq '" + employee.employeeNo + "'";
                                        const oRecoverRes = await fetch(sRecoverUrl, {
                                            headers: {
                                                "Authorization": "Basic " + btoa(BASIC_USER + ":" + BASIC_PASS),
                                                "Accept": "application/json"
                                            }
                                        });
                                        const oRecoverData = await oRecoverRes.json();
                                        const aRecoverResults = oRecoverData?.d?.results || [];
                                        if (aRecoverResults.length > 0) {
                                            js.uniqueJobsheetNo = aRecoverResults[0].jobs_no;
                                            console.log("Submit: Recovered jobs_no from DB for workflow " + js.workflowInstanceId + ": " + js.uniqueJobsheetNo);
                                        } else {
                                            MessageBox.error(
                                                "Cannot submit Jobsheet #" + js.jobsheetNo + 
                                                " — Jobsheet number could not be recovered. Please save again before submitting.",
                                                { title: "Submission Error" }
                                            );
                                            resolve(false);
                                            return;
                                        }
                                    } catch (oRecoverErr) {
                                        console.error("Submit: Failed to recover jobs_no:", oRecoverErr);
                                        MessageBox.error(
                                            "Cannot submit Jobsheet #" + js.jobsheetNo + 
                                            " — Jobsheet number could not be recovered. Please save again before submitting.",
                                            { title: "Submission Error" }
                                        );
                                        resolve(false);
                                        return;
                                    }
                                }

                                let taskId = null;

                                // Wait for task to reach READY state before patching
let taskReady = false;
for (let readyCheck = 1; readyCheck <= 30; readyCheck++) {
    try {
        const fullTask = await this._getLastTask(token, js.workflowInstanceId);
        if (fullTask && fullTask.id && fullTask.status === "READY") {
            taskId = fullTask.id;
            taskReady = true;
            console.log(` Task READY confirmed for Jobsheet #${js.jobsheetNo}: ${taskId}`);
            break;
        }
        console.warn(` READY check ${readyCheck}/30: status = ${fullTask?.status || "none"}`);
    } catch (e) {
        console.error(` READY check ${readyCheck}/30 error:`, e.message);
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
}

if (!taskReady) {
    MessageBox.warning(
        "Workflow for Jobsheet #" + js.jobsheetNo + " is not ready yet.\n\nPlease wait a few seconds and try submitting again.",
        { title: "Please Try Again", actions: [MessageBox.Action.CLOSE] }
    );
    resolve(false);
    return;
}

js.taskInstanceId = taskId;

const contextData = {
                                    employeeName: employee.employeeName,
                                    employeeNo: employee.employeeNo,
                                    clockDate: employee.clockDate,
                                    availableHours: oModel.getProperty("/availableHours"),
                                    companyCode: employee.companyCode || oModel.getProperty("/selectedCompany") || "1000",
                                    departmentCode: employee.departmentCode || oModel.getProperty("/selectedDepartment") || "DPT-IT",
                                    departmentName: employee.departmentName || "",
                                    companyName: employee.companyName || "",
                                    day: employee.day,
                                    publicHoliday: employee.publicHoliday,
                                    approverName: js.approverName || "",
                                    approverEmail: js.approverEmail || "",
                                    approverSap: js.approverSap || ""
                                };

                                let existingWorkflowLogs = [];

                                if (js.status === "Returned" || js.status === "Draft") {
                                    let existingWorkflowData = null;
                                    try {
                                        existingWorkflowData = await this._fetchJobsheetWorkflow(js.workflowInstanceId, "Returned");
                                        console.log(" Existing workflow data retrieved:", existingWorkflowData?.workflowLogs);
                                    } catch (error) {
                                        console.error(" Failed to fetch existing workflow data:", error.message);
                                    }

                                    console.log(existingWorkflowData);

                                    if (existingWorkflowData && existingWorkflowData?.workflowLogs) {
                                        existingWorkflowLogs = [...existingWorkflowData?.workflowLogs];
                                    }
                                }

                                existingWorkflowLogs.push({
                                    date_1: new Date().toISOString(),
                                    comment: "",
                                    status_1: "Pending",
                                    email: emailFromUrl
                                });

                                finalSubmissionData.push({
                                    "JobsNo": js.uniqueJobsheetNo,
                                    "Workflowid": js.workflowInstanceId,
                                    "EmpNo": contextData.employeeNo,
                                    "EmpName": contextData.employeeName,
                                    "StatusJs": "Pending",
                                    "TsDate": this._convertToSAPODataDate(contextData.clockDate, controller),
                                    "JsDate": "/Date(" + new Date().getTime() + ")/",
                                    "DayJs": contextData.day || "",
                                    "PubHoliday": contextData.publicHoliday || "",
                                    "Ph": "",
                                    "DeptCode": contextData.departmentCode || "",
                                    "DeptName": contextData.departmentName || "",
                                    "EmpCocode": contextData.companyCode || "",
                                    "EmpCocodeName": contextData.companyName || "",
                                    "ProjNo": js.project || "",
                                    "WbsNo": js.wbsNo || "",
                                    "Timefrom": js.timeFrom,
                                    "Timeto": js.timeTo,
                                    "DurationHrs": js.duration.toFixed(2),
                                    "NetworkNo": js.networkNo || "",
                                    "ActivityNo": js.activityNo || "",
                                    "WorkorderNo": js.workOrderNo || "",
                                    "ApproverName": contextData?.approverName,
                                    "Approver": contextData?.approverEmail,
                                    "PoNumber": js.ponumber || "",
                                    "WorkThBreak": js.workThroughBreak || ""
                                });

                                console.log(existingWorkflowLogs);

                              try {
    await this._patchTask(token, taskId, "Pending", "2", js, contextData, existingWorkflowLogs, controller, decodedEmail);
} catch (patchErr) {
    console.error(" PATCH task failed:", patchErr.message);
    MessageBox.warning(
        "The workflow for Jobsheet #" + js.jobsheetNo + " is not ready yet.\n\n" +
        "Please wait a few seconds and try submitting again.",
        {
            title: "Please Try Again",
            actions: [MessageBox.Action.CLOSE]
        }
    );
    resolve(false);
    return;
}

js.status = "Pending";

                                const mainIndex = allJobsheets.findIndex(item => item.jobsheetNo === js.jobsheetNo);
                                if (mainIndex >= 0) {
                                    allJobsheets[mainIndex] = js;
                                }

                                console.log(` Jobsheet #${js.jobsheetNo} submitted successfully`);
                            }

                            oModel.setProperty("/tempJobsheets", allJobsheets);
                            oModel.refresh(true);

                            await this._finalDeepSubmithandler(finalSubmissionData);

                            //  CALL TIMESHEET ALLOCATION API ONCE after all jobsheets are submitted
                            try {
                                const totalUsed = Number(oModel.getProperty("/totalHoursUsed")) || 0;
                                const available = Number(oModel.getProperty("/availableHours")) || 0;
                                await this._callTimesheetAllocationAPI(employee, totalUsed, available);
                            } catch (allocErr) {
                                // Non-blocking — log but don't fail the submit
                                console.error(" Timesheet allocation API error (non-blocking):", allocErr);
                            }

                            MessageToast.show("Jobsheets submitted successfully!");

                            setTimeout(() => {
                                controller.onNavBack();
                            }, 1500);

                            resolve(true);

                       } catch (e) {
    console.error(" Submit error:", e);

    const isWorkflowNotReady =
        e.message?.toLowerCase().includes("patch") ||
        e.message?.toLowerCase().includes("task instance") ||
        e.message?.toLowerCase().includes("workflow");

    if (isWorkflowNotReady) {
        MessageBox.warning(
            "The workflow is still being prepared and is not ready for submission.\n\n" +
            "Please wait a few seconds and click Submit again.",
            {
                title: "Workflow Not Ready — Please Try Again",
                actions: [MessageBox.Action.CLOSE]
            }
        );
    } else {
        MessageBox.error("Failed to submit jobsheets.\n\nError: " + e.message);
    }

    resolve(false);
}
                    }
                });
            });
        },

        /**
         *  NEW: Call Timesheet Allocation API - called ONCE per save/submit
         * Determines FULL vs PAR based on totalHoursUsed vs availableHours
         * @param {object} employee - Employee data from selectedTimesheet
         * @param {number} totalUsed - Total hours used across all jobsheets
         * @param {number} available - Total available hours from timesheet
         */
        _callTimesheetAllocationAPI: async function (employee, totalUsed, available) {
            const url = PROXY_BASE + API.UPDATE_ALLOCATION;

            // Determine allocation type
            // FULL = used all available hours (within rounding tolerance of 0.01)
            // PAR  = used some but not all
            const allocation = (available > 0 && Math.abs(totalUsed - available) < 0.01)
                ? "FULL"
                : "PAR";

            // Convert clockDate to OData datetime format for ClockDate field
            const clockDateOData = this._convertToSAPODataDate(employee.clockDate);

            const payload = {
                "EMP_ID": employee.employeeNo || "",
                "ZAPI_TS_HDR_TO_MLT": [
                    {
                        "EmpNo": employee.employeeNo || "",
                        "ClockDate": clockDateOData,
                        "Allocation": allocation
                    }
                ]
            };

            console.log(" Calling Timesheet Allocation API (once):", {
                url: url,
                allocation: allocation,
                totalUsed: totalUsed,
                available: available,
                payload: payload
            });

            const res = await fetch(url, {
                method: "POST",
                headers: {
                    "Authorization": "Basic " + btoa(BASIC_USER + ":" + BASIC_PASS),
                    "Content-Type": "application/json",
                    "Accept": "application/json"
                },
                body: JSON.stringify(payload)
            });

            if (!res.ok) {
                const errorText = await res.text();
                console.error(" Timesheet Allocation API Error:", res.status, errorText);
                throw new Error("Timesheet Allocation API failed: " + res.status);
            }

            const data = await res.json();
            console.log(" Timesheet Allocation API Response:", data, "| Allocation sent:", allocation);

            return data;
        },

        /**
         * Determine Approver for Jobsheet
         */
        _determineApprover: async function (empNo, companyCode, jobsheet) {
            const url = PROXY_BASE + API.DETERMINE_APPROVER;

            const payload = {
                Empno: empNo,
                Cocode: companyCode,
                Jsproject: jobsheet.projectType === 0 ? (jobsheet.project || "") : "",
                Jswbs: jobsheet.projectType === 0 ? (jobsheet.wbsNo || "") : "",
                MaintOrdFlg: jobsheet.projectType === 1 ? (jobsheet.workOrderNo || "") : ""
            };

            if (sessionStorage.getItem("UserRole") === "PAX_JS_DATA_ENTRY_OFFCIER_RSC") {
                payload.Cocode = sessionStorage.getItem("SubconJobsheetCompanyCode") || "";
            }

            console.log("📤 Calling Approver API with payload:", payload);

            try {
                const res = await fetch(url, {
                    method: "POST",
                    headers: {
                        "Authorization": "Basic " + btoa(BASIC_USER + ":" + BASIC_PASS),
                        "Content-Type": "application/json",
                        "Accept": "application/json"
                    },
                    body: JSON.stringify(payload)
                });

                if (!res.ok) {
                    const errorData = await res.text();
                    console.error("Approver API Error Response:", errorData);
                    throw new Error("Failed to determine approver from backend");
                }

                const data = await res.json();
                console.log("📥 Approver API Response:", data);

                if (data.d) {
                    return data.d;
                }

                return data;

            } catch (err) {
                console.error(" Error determining approver:", err);
                throw new Error("Unable to determine approver. Please contact administrator.");
            }
        },

        /**
         * Validate only editable jobsheets
         */
        _validateEditableJobsheets: function (jobsheets, controller) {
            const oModel = controller.getView().getModel();
            const available = Number(oModel.getProperty("/availableHours")) || 0;
            const allJobsheets = oModel.getProperty("/tempJobsheets") || [];
            const shiftData = oModel.getProperty("/shiftData");
            const userRole = oModel.getProperty("/userRole");

            let totalUsed = 0;
            for (let j = 0; j < allJobsheets.length; j++) {
                totalUsed += Number(allJobsheets[j].duration) || 0;
            }

            let editableAllocated = 0;

            for (let i = 0; i < jobsheets.length; i++) {
                let js = jobsheets[i];

                if (!js.timeFrom || !js.timeTo) {
                    MessageBox.error("Time From and Time To are required for Jobsheet #" + js.jobsheetNo);
                    return false;
                }

                if (shiftData) {
                    const timeFromValidation = ShiftMasterValidator.validateTimeFrom(js.timeFrom, shiftData);
                    if (!timeFromValidation.valid) {
                        MessageBox.error("Jobsheet #" + js.jobsheetNo + ": " + timeFromValidation.message);
                        return false;
                    }
                }

                if (shiftData) {
                    const timeToValidation = ShiftMasterValidator.validateTimeTo(js.timeTo, js.timeFrom, shiftData);
                    if (!timeToValidation.valid) {
                        MessageBox.error("Jobsheet #" + js.jobsheetNo + ": " + timeToValidation.message);
                        return false;
                    }
                }

                if (js.duration <= 0) {
                    MessageBox.error("Duration must be greater than 0 for Jobsheet #" + js.jobsheetNo);
                    return false;
                }

                console.log(js.project);

                if (js.projectType === 0) {
                    if (!js.project || js.project === "") {
                        MessageBox.error("Project No is required for Jobsheet #" + js.jobsheetNo);
                        return false;
                    }
                    if (!js.wbsNo || js.wbsNo === "") {
                        MessageBox.error("WBS No is required for Jobsheet #" + js.jobsheetNo);
                        return false;
                    }
                    if (js.project !== "IMHR") {
                        if (!js.networkNo || js.networkNo === "") {
                            MessageBox.error("Network No is required for Jobsheet #" + js.jobsheetNo);
                            return false;
                        }
                        if (!js.activityNo || js.activityNo === "") {
                            MessageBox.error("Activity No is required for Jobsheet #" + js.jobsheetNo);
                            return false;
                        }
                    }
                } else if (js.projectType === 1) {
                    if (!js.workOrderNo || js.workOrderNo === "") {
                        MessageBox.error("Work Order is required for Jobsheet #" + js.jobsheetNo);
                        return false;
                    }

                    if (userRole === "PAX_JS_DATA_ENTRY_OFFCIER_RSC") {
                        console.log(" Work Order (RSC text input):", js.workOrderNo);
                    } else {
                        console.log(" Work Order (dropdown):", js.workOrderNo);
                    }
                }

                editableAllocated += Number(js.duration) || 0;
            }

            return true;
        },

        _parseTimeToSeconds: function (sTime) {
            if (!sTime) return 0;
            const parts = sTime.split(":");
            const h = parseInt(parts[0], 10) || 0;
            const m = parseInt(parts[1], 10) || 0;
            const sec = parts.length > 2 ? (parseInt(parts[2], 10) || 0) : 0;
            return h * 3600 + m * 60 + sec;
        },

        /**
         * Get OAuth token
         */
        _getAccessToken: async function () {
            const tokenUrl = API.TOKEN_URL;
            const clientId = API.CLIENT_ID;
            const clientSecret = API.CLIENT_SECRET;

            const body = new URLSearchParams();
            body.append("grant_type", "client_credentials");

            const res = await fetch(tokenUrl, {
                method: "POST",
                headers: {
                    "Authorization": "Basic " + btoa(clientId + ":" + clientSecret),
                    "Content-Type": "application/x-www-form-urlencoded"
                },
                body: body
            });

            if (!res.ok) {
                throw new Error("Failed to fetch token");
            }

            const data = await res.json();
            return data.access_token;
        },

        /**
         * Generate jobsheet number from backend
         */
        _generateJobsheetNoFromBackend: async function (empNo, empCompanyCode) {
            const url = PROXY_BASE + API.GENERATE_JOBSHEET_NO;
            const payload = { Empno: empNo, EmpCocode: empCompanyCode };

            const res = await fetch(url, {
                method: "POST",
                headers: {
                    "Authorization": "Basic " + btoa(BASIC_USER + ":" + BASIC_PASS),
                    "Content-Type": "application/json",
                    "Accept": "application/json"
                },
                body: JSON.stringify(payload)
            });

            if (!res.ok) {
                throw new Error("Failed to generate Jobsheet Number");
            }

            const data = await res.json();
            if (!data || !data.JsNum) {
                throw new Error("Invalid Jobsheet Number response");
            }

            return data.JsNum;
        },

        /**
         * Create workflow instance
         */
        _callWorkflowAPI: async function (token, jobsheet, ctx, controller, userEmail, userRole) {
            const url = WORKFLOW_BASE + "/workflow-instances";

            const payload = {
                "definitionId": API.WF_DEFINITION_ID,
                "context": {
                    "jobsheetinputs": {
                        "JobSheetID": jobsheet.uniqueJobsheetNo,
                        "EmployeeName": ctx.employeeName,
                        "Date": "/Date(" + new Date().getTime() + ")/",
                        "TS_DATE": this._convertToSAPODataDate(ctx.clockDate, controller),
                        "TimeFrom": jobsheet.timeFrom,
                        "TimeTo": jobsheet.timeTo,
                        "Duration": jobsheet.duration.toFixed(2),
                        "ProjectNo": jobsheet.project || "",
                        "WBSNo": jobsheet.wbsNo || "",
                        "NetworkNo": jobsheet.networkNo || "",
                        "ActivityNo": jobsheet.activityNo || "",
                        "WorkOrderNo": jobsheet.workOrderNo || "",
                        "workOrder": jobsheet.workOrderNo || "",
                        "Status": "Draft",
                        "SAPStatus": "",
                        "CompanyCode": ctx.companyCode || "",
                        "DepartmentCode": ctx.departmentCode || "",
                        "AssignmentType": jobsheet.projectType === 0 ? "Project" : "WorkOrder",
                        "EmployeeNumber": ctx.employeeNo,
                        "JobSheetRequest": "1",
                        "Days": ctx.day || "",
                        "DeptName": ctx.departmentName || "",
                        "CompanyName": ctx.companyName || "",
                        "Ph": "",
                        "PublicHoliday": ctx.publicHoliday || "",
                        "RequestorRole": userRole || sessionStorage.getItem("role") || "",
                        "RequestorEmail": userEmail || sessionStorage.getItem("email") || "",
                        "PoNumber": jobsheet.ponumber || "",
                        "WorkThBreak": jobsheet.workThroughBreak || ""
                    }
                }
            };

            console.log(payload);

            const res = await fetch(url, {
                method: "POST",
                headers: {
                    "Authorization": "Bearer " + token,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify(payload)
            });

            if (!res.ok) {
                throw new Error("Workflow API failed");
            }

            return await res.json();
        },

        /**
         * Get last task ID
         */
        _getLastTaskId: async function (token, workflowInstanceId) {
            const url = WORKFLOW_BASE + "/task-instances?workflowInstanceId=" + encodeURIComponent(workflowInstanceId);

            console.log(" Fetching task instances from:", url);

            try {
                const res = await fetch(url, {
                    method: "GET",
                    headers: {
                        "Authorization": "Bearer " + token,
                        "Accept": "application/json"
                    }
                });

                if (!res.ok) {
                    console.error(` HTTP Error: ${res.status} ${res.statusText}`);
                    throw new Error(`Failed to fetch task instances: ${res.status} ${res.statusText}`);
                }

                const data = await res.json();
                console.log(" Raw API response:", data);

                const tasks = Array.isArray(data) ? data : (data?.value || []);
                console.log(` Tasks found: ${tasks.length}`);

                if (!tasks || tasks.length === 0) {
                    console.warn(" No task instances found for workflow:", workflowInstanceId);
                    return null;
                }

                const lastTask = tasks[tasks.length - 1];
                const taskId = lastTask?.id;

                if (!taskId) {
                    console.warn(" Last task has no ID");
                    return null;
                }

                console.log(" Last task ID retrieved:", taskId);
                return taskId;

            } catch (error) {
                console.error(" Error in _getLastTaskId:", error.message);
                throw error;
            }
        },

        _getLastTask: async function (token, workflowInstanceId) {
    const url = WORKFLOW_BASE + "/task-instances?workflowInstanceId=" + encodeURIComponent(workflowInstanceId);

    const res = await fetch(url, {
        method: "GET",
        headers: {
            "Authorization": "Bearer " + token,
            "Accept": "application/json"
        }
    });

    if (!res.ok) throw new Error(`Failed to fetch task instances: ${res.status}`);

    const data = await res.json();
    const tasks = Array.isArray(data) ? data : (data?.value || []);
    if (!tasks || tasks.length === 0) return null;

    return tasks[tasks.length - 1];
},

        /**
         * Patch task
         */
        _patchTask: async function (token, taskId, status, request, jobsheet, ctx, workflow, controller, userEmail, userRole) {
            const url = WORKFLOW_BASE + "/task-instances/" + encodeURIComponent(taskId);

            const payload = {
                "status": "COMPLETED",
                "decision": "submit",
                "context": {
                    "employeeNumber": ctx.employeeNo,
                    "employeeName": ctx.employeeName,
                    "date": "/Date(" + new Date().getTime() + ")/",
                    "tsDate": this._convertToSAPODataDate(ctx.clockDate, controller),
                    "day": ctx.day || "",
                    "departmentCode": ctx.departmentCode || "",
                    "departmentName": ctx.departmentName || "",
                    "companyCode": ctx.companyCode || "",
                    "companyName": ctx.companyName || "",
                    "publicHoliday": ctx.publicHoliday || "",
                    "jobsheetNumber": jobsheet.uniqueJobsheetNo,
                    "status": status,
                    "timeFrom": jobsheet.timeFrom,
                    "timeTo": jobsheet.timeTo,
                    "duration": jobsheet.duration.toFixed(2),
                    "assignmentType": jobsheet.projectType === 0 ? "Project" : "WorkOrder",
                    "projectNo": jobsheet.project || "",
                    "wBSNo": jobsheet.wbsNo || "",
                    "networkNo": jobsheet.networkNo || "",
                    "activityNo": jobsheet.activityNo || "",
                    "workOrderNo": jobsheet.workOrderNo || "",
                    "workOrder": jobsheet.workOrderNo || "",
                    "requestorRole": userRole || sessionStorage.getItem("role") || "",
                    "requestorEmail": userEmail || sessionStorage.getItem("email") || "",
                    "jobsheetRequest": request,
                    "workflowLogs": workflow,
                    "approverName": status === "Draft" ? "" : ctx?.approverName,
                    "approverEmail": status === "Draft" ? "" : ctx?.approverEmail,
                    "poNumber": jobsheet.ponumber || "",
                    "workThBreak": jobsheet.workThroughBreak || ""
                }
            };

            console.log(payload);

            const res = await fetch(url, {
                method: "PATCH",
                headers: {
                    "Authorization": "Bearer " + token,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify(payload)
            });

            if (!res.ok) {
                throw new Error("Failed to PATCH task instance");
            }

            return true;
        },

        _fetchJobsheetWorkflow: async function (instanceId, status) {
            const sUrl = `${API.WF_BASE}/workflow-instances/${instanceId}/context`;

            try {
                const response = await fetch(sUrl, {
                    method: "GET",
                    headers: {
                        "Content-Type": "application/json"
                    }
                });

                if (!response.ok) {
                    throw new Error(`HTTP error! Status: ${response.status}`);
                }

                const data = await response.json();
                console.log(" Full workflow context received:", data);

                let oDataSource;

                if (status === "Draft" && data.startEvent) {
                    oDataSource = data.startEvent.jobsheetinputs;
                    console.log(" Using Draft data from startEvent.jobsheetinputs");
                } else if (status === "Returned" && data.form_approvalOfJobsheet_2) {
                    oDataSource = data.form_approvalOfJobsheet_2;
                    console.log(" Using Returned data from form_approvalOfJobsheet_2");
                } else {
                    console.warn(" Status-specific data not found, returning full context");
                    oDataSource = data.context || data;
                }

                console.log(" Extracted data source:", oDataSource);
                return oDataSource;

            } catch (error) {
                console.error(" Error fetching workflow context:", error);
                throw error;
            }
        },

        /**
         * Convert date to SAP OData format
         */
        _convertToSAPODataDate: function (dateStr) {
            if (!dateStr) return "";

            let year, month, day;

            if (typeof dateStr === "string") {
                if (dateStr.includes("/")) {
                    const parts = dateStr.split("/");
                    day = parts[0];
                    month = parts[1];
                    year = parts[2];
                } else if (dateStr.includes("-")) {
                    const parts = dateStr.split("-");
                    if (parts[0].length === 4) {
                        year = parts[0];
                        month = parts[1];
                        day = parts[2];
                    } else {
                        day = parts[0];
                        month = parts[1];
                        year = parts[2];
                    }
                }
            } else if (dateStr instanceof Date) {
                year = dateStr.getUTCFullYear();
                month = dateStr.getUTCMonth() + 1;
                day = dateStr.getUTCDate();
            }

            const d = new Date(Date.UTC(
                parseInt(year, 10),
                parseInt(month, 10) - 1,
                parseInt(day, 10),
                0, 0, 0, 0
            ));

            return "/Date(" + d.getTime() + ")/";
        },

        /**
         * Final deep submit handler
         */
        _finalDeepSubmithandler: async function (finalSubmissionData) {
            let finalPayload = {
                EmpNo: finalSubmissionData[0]?.EmpNo,
                TsDate: finalSubmissionData[0]?.TsDate,
                ZAPIT_JS_HDR_TO_ITM: finalSubmissionData
            };

            console.log("finalPayload", finalPayload);

            const url = PROXY_BASE + API.DEEP_SUBMIT_JOBSHEET;

            try {
                const res = await fetch(url, {
                    method: "POST",
                    headers: {
                        "Authorization": "Basic " + btoa(BASIC_USER + ":" + BASIC_PASS),
                        "Content-Type": "application/json",
                        "Accept": "application/json"
                    },
                    body: JSON.stringify(finalPayload)
                });

                if (!res.ok) {
                    const errorData = await res.text();
                    console.error("Final Submission API Error Response:", errorData);
                    throw new Error("Failed to submit final jobsheet data to backend");
                }

                const data = await res.json();
                console.log("Final Submission API Response:", data);

                return true;

            } catch (err) {
                console.error(" Error in final submission:", err);
                throw new Error("Unable to submit final jobsheet data. Please contact administrator.");
            }
        }

    };
});