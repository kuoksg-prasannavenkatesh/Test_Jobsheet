sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/m/Popover",
    "sap/m/SearchField",
    "sap/m/List",
    "sap/m/StandardListItem",
    "sap/m/Text",
    "sap/m/VBox",
    "sap/ui/core/Item",
    "sap/m/Toolbar",
    "sap/m/Title"
], function (Controller, JSONModel, Popover, SearchField, List, StandardListItem, Text, VBox, Item, Toolbar, Title) {
    "use strict";

    /**
     * ComboBox-style Dropdown with Real-time Search
     * Professional design with unlimited record support
     */
    return {

        /**
         * Create a ComboBox-like dropdown Popover with real-time search
         * @param {Object} oSource - The source Input field
         * @param {Array} aItems - Full list of items
         * @param {String} sKeyField - Key field name
         * @param {String} sTextField - Text field name
         * @param {Function} fnSelect - Callback when item is selected
         * @param {Object} oConfig - Additional configuration
         */
        createValueHelpPopover: function (oSource, aItems, sKeyField, sTextField, fnSelect, oConfig) {
            oConfig = oConfig || {};

            const sPopoverId = oConfig.popoverId || "valueHelpPopover_" + Date.now();

            // Popover Model with all data
            const oPopoverModel = new JSONModel({
                items: aItems || [],
                allItems: aItems || [],
                totalItems: (aItems || []).length,
                searchValue: "",
                filteredCount: (aItems || []).length
            });

            // Real-time Search Field
            const oSearchField = new SearchField({
                placeholder: "Type to search...",
                liveChange: function (oEvent) {
                    const sSearchValue = oEvent.getParameter("newValue") || "";
                    oPopoverModel.setProperty("/searchValue", sSearchValue);

                    // Real-time filtering as user types
                    const aFilteredItems = aItems.filter(function (oItem) {
                        const sText = String(oItem[sTextField] || "").toLowerCase();
                        const sKey = String(oItem[sKeyField] || "").toLowerCase();
                        const sQuery = sSearchValue.toLowerCase();
                        return sText.includes(sQuery) || sKey.includes(sQuery);
                    });

                    oPopoverModel.setProperty("/items", aFilteredItems);
                    oPopoverModel.setProperty("/filteredCount", aFilteredItems.length);
                },
                search: function (oEvent) {
                    const sSearchValue = oEvent.getParameter("query") || "";
                    oPopoverModel.setProperty("/searchValue", sSearchValue);

                    const aFilteredItems = aItems.filter(function (oItem) {
                        const sText = String(oItem[sTextField] || "").toLowerCase();
                        const sKey = String(oItem[sKeyField] || "").toLowerCase();
                        const sQuery = sSearchValue.toLowerCase();
                        return sText.includes(sQuery) || sKey.includes(sQuery);
                    });

                    oPopoverModel.setProperty("/items", aFilteredItems);
                    oPopoverModel.setProperty("/filteredCount", aFilteredItems.length);
                },
                width: "100%"
            });

            // Data List styled like ComboBox dropdown
            const oList = new List({
                id: sPopoverId + "_list",
                items: {
                    path: "/items",
                    template: new StandardListItem({
                        title: "{" + sTextField + "}",
                        description: "{" + sKeyField + "}",
                        type: "Active",
                        highlight: "None",
                        adaptTitleSize: false,
                        press: function (oEvent) {
                            const oSelectedItem = oEvent.getSource().getBindingContext().getObject();
                            // Update Input field with selected value immediately
                            oSource.setValue(oSelectedItem[sTextField]);
                            // Call the selection callback
                            fnSelect(oSelectedItem);
                            // Close popover
                            oPopover.close();
                        }
                    })
                },
                noDataText: "No items found",
                growing: true,
                growingScrollToLoad: true,
                growingThreshold: 25,
                mode: "SingleSelectMaster",
                class: "sapUiNoMargin"
            });

            oList.setModel(oPopoverModel);

            // Toolbar with search
            const oToolbar = new Toolbar({
                content: [
                    oSearchField
],
                design: "Solid",
                class: "sapUiSmallMarginBegin sapUiSmallMarginEnd sapUiSmallMarginTop"
            });

            // Container with proper styling
            const oContent = new VBox({
                items: [oToolbar, oList],
                fitContainer: true,
                class: "sapUiNoMargin sapUiNoContentPadding"
            });

            // Create Popover with ComboBox-like appearance
            const oPopover = new Popover({
                id: sPopoverId,
                content: [oContent],
                placement: "Bottom",
                showHeader: false,
                contentWidth: "auto",
                contentHeight: "320px",
                modal: false,
                offsetX: 0,
                offsetY: 2,
                showArrow: true
            });

            oPopover.setModel(oPopoverModel);

            return oPopover;
        },

        /**
         * Load data with lazy loading from backend
         * @param {String} sUrl - API endpoint
         * @param {Object} oHeaders - Request headers
         * @param {Number} iTop - Records per page
         * @param {Number} iSkip - Records to skip
         */
        loadDataWithLazyLoading: async function (sUrl, oHeaders, iTop, iSkip) {
            try {
                const sFullUrl = sUrl.includes("?")
                    ? sUrl + "&$top=" + iTop + "&$skip=" + iSkip
                    : sUrl + "?$top=" + iTop + "&$skip=" + iSkip;

                const oResponse = await fetch(sFullUrl, {
                    method: "GET",
                    headers: oHeaders
                });

                if (!oResponse.ok) {
                    throw new Error("HTTP " + oResponse.status);
                }

                const oData = await oResponse.json();
                return {
                    items: oData.value || oData.d?.results || [],
                    total: oData["odata.count"] || oData.d?.__count || 0
                };
            } catch (oError) {
                console.error("Error loading data:", oError);
                return { items: [], total: 0 };
            }
        }
    };
});
