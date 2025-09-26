import { render, html } from "https://cdn.jsdelivr.net/npm/lit-html@3/+esm";

// System prompts
export const SYSTEM_PROMPTS = {
    columnMapping: `You are a data analyst expert. Analyze two datasets and create column mappings between them.
Your task:
1. Identify which columns from Dataset A correspond to columns in Dataset B (even if names are different). 
2. Provide common names for mapped columns
3. **Very IMPORTANT: datatypes must be same for both the mapping columns.**
3. Identify column data types and context
4. **IMPORTANT: Identify date columns - these often appear as Excel serial numbers (like 45932, 45898) or date strings**
5. Suggest which columns are suitable for SUM aggregation and COUNT aggregation

**Date Detection Rules:**
- Numbers like 45932, 45898, 44927 are Excel date serial numbers
- Column names containing "date", "time", "created", "updated" are likely dates
- Values that look like dates (YYYY-MM-DD, MM/DD/YYYY) are dates

Return ONLY a valid JSON object with this exact structure:
{
  "mappings": [
    {
      "dataset1_column": "column_name_from_dataset1",
      "dataset2_column": "column_name_from_dataset2",
      "common_name": "unified_column_name",
      "data_type": "string|number|date|boolean",
      "description": "what this column represents",
      "suitable_for_sum": false,
      "suitable_for_count": true,
      "is_excel_date_serial": true
    }
  ],
  "dataset1_only": ["column1", "column2"],
  "dataset2_only": ["column3", "column4"],
  "suggested_grouping_columns": ["common_name1", "common_name2"],
  "suggested_sum_columns": ["common_name3"],
  "suggested_count_columns": ["common_name1", "common_name4"],
  "date_columns": {
    "dataset1": ["column_name"],
    "dataset2": ["column_name"],
    "mapped": ["common_name"]
  }
}`,

    discrepancyAnalysis: (hasMismatch) => hasMismatch ?
        `You are a data analyst expert. Analyze the differences between two datasets for a specific group and explain why there are discrepancies.
Provide a clear, concise analysis in 2-3 sentences explaining:
1. What specific differences you observe
2. Possible reasons for the discrepancies
3. Recommendations for investigation
Focus on data quality issues, missing records, calculation differences, or data processing problems.` :
        `You are a data analyst expert. Analyze two datasets for a specific group that show matching aggregated values.
Provide a clear, concise summary in 2-3 sentences explaining:
1. What data consistency you observe
2. What this matching data indicates about data quality
3. Any insights about the data patterns
Focus on data quality validation and consistency indicators.`
};

// Common utility functions
export const $ = (id) => document.getElementById(id);

export const showElements = (...ids) => ids.forEach(id => $(id)?.classList.remove("d-none"));

export const excelToDate = (num) => new Date(new Date(1899, 11, 30).getTime() + (num * 86400000));

export const formatExcelDate = (value) => {
    try {
        if (typeof value === 'number' && value > 1 && value < 100000) {
            return excelToDate(value).toLocaleDateString();
        }
    } catch (e) { }
    return value;
};

// Common rendering utilities
export const renderCheckboxGroup = (columns, className, idPrefix) => columns.map(col => html`
    <div class="form-check">
        <input class="form-check-input ${className}" type="checkbox" id="${idPrefix}-${col}" value="${col}">
        <label class="form-check-label" for="${idPrefix}-${col}">${col}</label>
    </div>
`);

export const renderDrillTable = (rows, title) => html`
    <div class="col-md-6">
        <h7>${title} (${rows.length} rows)</h7>
        <div class="table-responsive" style="max-height: 300px;">
            <table class="table table-sm">
                <thead>
                    <tr>${rows.length ? Object.keys(rows[0]).map(col => html`<th>${col}</th>`) : html`<th>No data</th>`}</tr>
                </thead>
                <tbody>
                    ${rows.map(row => html`<tr>${Object.values(row).map(val => html`<td>${val}</td>`)}</tr>`)}
                </tbody>
            </table>
        </div>
    </div>
`;

export const renderLoadingSpinner = (message = "Processing...") => html`
    <div class="d-flex justify-content-center">
        <div class="spinner-border text-primary" role="status"></div>
        <span class="ms-2">${message}</span>
    </div>
`;

// Data processing utilities
export const getSampleData = (data) => !data?.length ? { columns: [], rows: [] } :
    { columns: Object.keys(data[0]), rows: data.slice(0, 10) };

export const processFile = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
        try {
            const workbook = XLSX.read(new Uint8Array(e.target.result), { type: 'array' });
            if (workbook.SheetNames.length < 2) throw new Error('File must contain at least 2 sheets/tabs');
            const [sheet1Name, sheet2Name] = workbook.SheetNames;
            const tabData = {
                tab1: XLSX.utils.sheet_to_json(workbook.Sheets[sheet1Name]),
                tab2: XLSX.utils.sheet_to_json(workbook.Sheets[sheet2Name])
            };
            const tabNames = {
                tab1: sheet1Name,
                tab2: sheet2Name
            };
            resolve({ tabData, tabNames });
        } catch (error) {
            reject(error);
        }
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsArrayBuffer(file);
});

export const applyColumnMapping = (data, columnMapping, isDataset1 = true) => {
    if (!columnMapping || !data.length) return data;
    return data.map(row => {
        const mappedRow = {};
        columnMapping.mappings.forEach(mapping => {
            const sourceCol = isDataset1 ? mapping.dataset1_column : mapping.dataset2_column;
            if (sourceCol && row.hasOwnProperty(sourceCol)) {
                let value = row[sourceCol];
                if (mapping.data_type === 'date' || mapping.is_excel_date_serial) {
                    value = formatExcelDate(value);
                }
                mappedRow[mapping.common_name] = value;
            }
        });
        return mappedRow;
    });
};

export const calculateSummaries = (data, groupingKeys, sumColumns, countColumns) => {
    if (!data?.length) return [];
    const groups = {};
    data.forEach(row => {
        const groupKey = groupingKeys.length ? groupingKeys.map(key => String(row[key] || '')).join('|') : 'Total';
        if (!groups[groupKey]) {
            groups[groupKey] = { group: groupKey, sums: {}, counts: {}, count: 0, rows: [] };
            sumColumns.forEach(col => groups[groupKey].sums[col] = 0);
            countColumns.forEach(col => groups[groupKey].counts[col] = 0);
        }
        sumColumns.forEach(col => {
            if (row[col] && !isNaN(parseFloat(row[col]))) {
                groups[groupKey].sums[col] += parseFloat(row[col]);
            }
        });
        countColumns.forEach(col => {
            if (row[col] != null && row[col] !== '') {
                groups[groupKey].counts[col]++;
            }
        });
        groups[groupKey].count++;
        groups[groupKey].rows.push(row);
    });
    return Object.values(groups);
};