    sap.ui.define(["sap/ui/core/library"], (coreLibrary) => ({
    /**
    * Formats a date string to DD/MM/YYYY format
    * @param {string} dateString - The date string to format
    * @returns {string} The formatted date string
    */
    formatDate: (dateString) => {
        if (!dateString) return ""

        var oDate
        if (typeof dateString === "string" && dateString.indexOf("/Date(") !== -1) {
        var timestamp = dateString.replace(/^\/Date$$(\d+)$$\/$/g, "$1")
        oDate = new Date(Number.parseInt(timestamp, 10))
        } else {
        oDate = new Date(dateString)
        }

        if (isNaN(oDate.getTime())) return dateString

        var day = oDate.getDate().toString().padStart(2, "0")
        var month = (oDate.getMonth() + 1).toString().padStart(2, "0")
        var year = oDate.getFullYear()

        return day + "/" + month + "/" + year
    },

    /**
    * Formats a date and time string to DD/MM/YYYY HH:MM format
    * @param {string|Date} dateTime - The date and time to format
    * @returns {string} The formatted date and time string
    */
    formatDateTime: (dateTime) => {
        if (!dateTime) return ""

        var oDate
        if (dateTime instanceof Date) {
        oDate = dateTime
        } else if (typeof dateTime === "string" && dateTime.indexOf("/Date(") !== -1) {
        var timestamp = dateTime.replace(/^\/Date$$(\d+)$$\/$/g, "$1")
        oDate = new Date(Number.parseInt(timestamp, 10))
        } else {
        oDate = new Date(dateTime)
        }

        if (isNaN(oDate.getTime())) return dateTime

        var day = oDate.getDate().toString().padStart(2, "0")
        var month = (oDate.getMonth() + 1).toString().padStart(2, "0")
        var year = oDate.getFullYear()
        var hours = oDate.getHours().toString().padStart(2, "0")
        var minutes = oDate.getMinutes().toString().padStart(2, "0")

        return day + "/" + month + "/" + year + " " + hours + ":" + minutes
    },

    /**
    * Formats the status state for ObjectStatus control
    * @param {string} status - The status text
    * @returns {string} The sap.ui.core.ValueState value
    */
    formatStatusState: (status) => {
        if (!status) return "None"

        switch (status) {
        case "Pending":
        case "In Review":
            return coreLibrary.ValueState.Warning
        case "Approved":
        case "Completed":
            return coreLibrary.ValueState.Success
        case "Returned":
            return coreLibrary.ValueState.Error
        case "Return":
            return coreLibrary.ValueState.Warning
        case "Draft":
            return coreLibrary.ValueState.Information
        default:
            return "None"
        }
    },

    /**
    * Formats the action icon based on action type
    * @param {string} action - The action type
    * @returns {string} The icon path
    */
    formatActionIcon: (action) => {
        if (!action) return "sap-icon://activity-items"

        if (action.indexOf("Approve") !== -1) return "sap-icon://accept"
        if (action.indexOf("Reject") !== -1) return "sap-icon://decline"
        if (action.indexOf("Return") !== -1) return "sap-icon://undo"
        if (action.indexOf("Submit") !== -1) return "sap-icon://paper-plane"
        if (action.indexOf("Create") !== -1) return "sap-icon://create"
        if (action.indexOf("Edit") !== -1) return "sap-icon://edit"
        if (action.indexOf("Delete") !== -1) return "sap-icon://delete"
        if (action.indexOf("View") !== -1) return "sap-icon://display"

        return "sap-icon://activity-items"
    },
    }))
