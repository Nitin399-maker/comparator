import { render, html } from "https://cdn.jsdelivr.net/npm/lit-html@3/+esm";
import { bootstrapAlert } from "https://cdn.jsdelivr.net/npm/bootstrap-alert@1";
import { openaiConfig } from "https://cdn.jsdelivr.net/npm/bootstrap-llm-provider@1.2";
import {
    SYSTEM_PROMPTS,
    $,
    showElements,
    renderCheckboxGroup,
    renderDrillTable,
    renderLoadingSpinner,
    getSampleData,
    processFile,
    applyColumnMapping,
    calculateSummaries
} from './utils.js';

let tabData = { tab1: null, tab2: null }, tabNames = { tab1: '', tab2: '' };
let columnMapping = null, selectedGroupingKeys = [], selectedSumColumns = [], selectedCountColumns = [];
let provider = null, currentModel = "gpt-4.1-mini";

const initLLM = async (show = false) => {
    try {
        const cfg = await openaiConfig({
            title: "LLM Configuration for Data Mismatch Detection",
            defaultBaseUrls: ["https://api.openai.com/v1", "https://openrouter.ai/api/v1"],
            show,
        });
        provider = { baseUrl: cfg.baseUrl, apiKey: cfg.apiKey };
    } catch (e) {
        bootstrapAlert({ body: `Failed to configure LLM: ${e.message}`, color: "danger" });
    }
};

const getColumnMapping = async () => {
    if (!provider) {
        await initLLM();
        if (!provider) throw new Error("LLM not configured");
    }
    const [sample1, sample2] = [getSampleData(tabData.tab1), getSampleData(tabData.tab2)];
    
    const userPrompt = `Dataset A (${tabNames.tab1}):
Columns: ${sample1.columns.join(', ')}
Sample Data:
${JSON.stringify(sample1.rows, null, 2)}

Dataset B (${tabNames.tab2}):
Columns: ${sample2.columns.join(', ')}
Sample Data:
${JSON.stringify(sample2.rows, null, 2)}

Create column mappings and analysis. Pay special attention to identifying date columns that may appear as Excel serial numbers.`;

    try {
        const response = await fetch(`${provider.baseUrl}/chat/completions`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${provider.apiKey}` },
            body: JSON.stringify({
                model: currentModel,
                messages: [
                    {role:"system",content: SYSTEM_PROMPTS.columnMapping},
                    {role:"user",content:userPrompt},
                ],
            }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error?.message || `HTTP ${response.status}`);
        const content = data.choices[0].message.content.trim();
        const jsonMatch = content.match(/\{[\s\S]*\}/);
        if (!jsonMatch) throw new Error("No valid JSON found in LLM response");
        return JSON.parse(jsonMatch[0]);
    } catch (error) {
        console.error("LLM Error:", error);
        throw new Error(`LLM analysis failed: ${error.message}`);
    }
};

const renderMetadata = () => {
    const mappedColumns = columnMapping.mappings.filter(mapping =>
        mapping.dataset1_column && mapping.dataset2_column
    );
    const template = html`
        <h7>Mapped Columns (Present in Both Sheets)</h7>
        <div class="table-responsive mb-3">
            <table class="table table-sm">
                <thead>
                    <tr><th>${tabNames.tab1}</th><th>${tabNames.tab2}</th><th>Common Name<th>Type</th><th>Description</th></tr>
                </thead>
                <tbody>
                    ${mappedColumns.map(mapping => html`
                        <tr class="match ${mapping.data_type === 'date' || mapping.is_excel_date_serial ? 'table-warning' : ''}">
                            <td>${mapping.dataset1_column}</td>
                            <td>${mapping.dataset2_column}</td>
                            <td><strong>${mapping.common_name}</strong> ${mapping.data_type === 'date' ? '📅' : ''}</td>
                            <td>${mapping.data_type}</td>
                            <td>${mapping.description}</td>
                        </tr>
                    `)}
                </tbody>
            </table>
        </div>
        <div class="row">
        <div class="col-md-4">
            <div class="card match">
            <div class="card-body text-center">
                <h5>${mappedColumns.length}</h5>
                <small class="text-muted">Mapped Columns</small>
            </div>
            </div>
        </div>
        </div>
        <h6 class="mt-3">Row Count Comparison</h6>
        <div class="row">
            ${[tabNames.tab1, tabNames.tab2, 'Match'].map((label, idx) => {
                const count = idx === 0 ? tabData.tab1.length :
                             idx === 1 ? tabData.tab2.length :
                             (tabData.tab1.length === tabData.tab2.length ? '✅' : '❌');
                const isMatch = label === 'Match';
                return html`
                    <div class="col-md-4">
                        <div class="card ${isMatch ? (tabData.tab1.length === tabData.tab2.length ? 'match' : 'mismatch') : ''}">
                            <div class="card-body text-center">
                                <h5>${count}</h5>
                                <small class="text-muted">${label}</small>
                            </div>
                        </div>
                    </div>
                `;
            })}
        </div>
    `;
    render(template, $('metadata-results'));
};

const renderAggregationControls = () => {
    const mappedCommonNames = columnMapping.mappings
        .filter(mapping => mapping.dataset1_column && mapping.dataset2_column)
        .map(mapping => mapping.common_name);
    const filterMappedColumns = (suggestedColumns) =>
        (suggestedColumns || []).filter(col => mappedCommonNames.includes(col));

    const template = html`
        <div class="alert alert-info mb-3">
            <i class="bi bi-info-circle me-1"></i>
            Select columns for grouping and aggregation (only showing mapped columns present in both sheets)
        </div>
        <div class="row mb-3">
            <div class="col-md-4">
                <label class="form-label fw-bold">Grouping Columns:</label>
                ${renderCheckboxGroup(filterMappedColumns(columnMapping.suggested_grouping_columns), 'grouping-key', 'group')}
            </div>
            <div class="col-md-4">
                <label class="form-label fw-bold">Sum Columns:</label>
                ${renderCheckboxGroup(filterMappedColumns(columnMapping.suggested_sum_columns), 'sum-column', 'sum')}
            </div>
            <div class="col-md-4">
                <label class="form-label fw-bold">Count Columns:</label>
                ${renderCheckboxGroup(filterMappedColumns(columnMapping.suggested_count_columns), 'count-column', 'count')}
            </div>
        </div>
    `;
    render(template, $('grouping-keys'));
};

const compareSummaries = () => {
    selectedGroupingKeys = Array.from(document.querySelectorAll('.grouping-key:checked')).map(cb => cb.value);
    selectedSumColumns = Array.from(document.querySelectorAll('.sum-column:checked')).map(cb => cb.value);
    selectedCountColumns = Array.from(document.querySelectorAll('.count-column:checked')).map(cb => cb.value);
    if (selectedSumColumns.length === 0 && selectedCountColumns.length === 0) {
        bootstrapAlert({ body: "Please select at least one sum or count column", color: "warning" });
        return;
    }
    const [mappedData1, mappedData2] = [
        applyColumnMapping(tabData.tab1, columnMapping, true), 
        applyColumnMapping(tabData.tab2, columnMapping, false)
    ];
    const [summary1, summary2] = [
        calculateSummaries(mappedData1, selectedGroupingKeys, selectedSumColumns, selectedCountColumns),
        calculateSummaries(mappedData2, selectedGroupingKeys, selectedSumColumns, selectedCountColumns)
    ];
    const allGroups = [...new Set([...summary1.map(s => s.group), ...summary2.map(s => s.group)])];
    const comparison = allGroups.map(group => {
        const s1 = summary1.find(s => s.group === group) || { sums: {}, counts: {}, count: 0, rows: [] };
        const s2 = summary2.find(s => s.group === group) || { sums: {}, counts: {}, count: 0, rows: [] };
        [...selectedSumColumns, ...selectedCountColumns].forEach(col => {
            if (!s1.sums[col]) s1.sums[col] = 0;
            if (!s2.sums[col]) s2.sums[col] = 0;
            if (!s1.counts[col]) s1.counts[col] = 0;
            if (!s2.counts[col]) s2.counts[col] = 0;
        });
        let hasMismatch = false;
        selectedSumColumns.forEach(col => {
            if (Math.abs(s1.sums[col] - s2.sums[col]) > 0.01) hasMismatch = true;
        });
        selectedCountColumns.forEach(col => {
            if (s1.counts[col] !== s2.counts[col]) hasMismatch = true;
        });
        return {
            group, tab1Sums: s1.sums, tab2Sums: s2.sums, tab1Counts: s1.counts, tab2Counts: s2.counts,
            hasMismatch, tab1Rows: s1.rows, tab2Rows: s2.rows
        };
    });
    renderSummaryComparison(comparison);
};

const renderSummaryComparison = (comparison) => {
    const template = html`
        <h6>Summary Comparison ${selectedGroupingKeys.length ? `(Grouped by: ${selectedGroupingKeys.join(', ')})` : '(Overall Total)'}</h6>
        <div class="table-responsive">
            <table class="table table-sm">
                <thead>
                    <tr>
                        <th>Group</th>
                        ${selectedSumColumns.map(col => html`<th>${tabNames.tab1} ${col} (Sum)</th><th>${tabNames.tab2} ${col} (Sum)</th>`)}
                        ${selectedCountColumns.map(col => html`<th>${tabNames.tab1} ${col} (Count)</th><th>${tabNames.tab2} ${col} (Count)</th>`)}
                        <th>Status</th>
                    </tr>
                </thead>
                <tbody>
                    ${comparison.map(comp => html`
                        <tr class="${comp.hasMismatch ? 'mismatch clickable-row' : 'match clickable-row'}" @click=${() => drillDown(comp)}>
                            <td>${comp.group}</td>
                            ${selectedSumColumns.map(col => html`<td>${(comp.tab1Sums[col] || 0).toFixed(2)}</td><td>${(comp.tab2Sums[col] || 0).toFixed(2)}</td>`)}
                            ${selectedCountColumns.map(col => html`<td>${comp.tab1Counts[col] || 0}</td><td>${comp.tab2Counts[col] || 0}</td>`)}
                            <td>${comp.hasMismatch ? '❌ Mismatch' : '✅ Match'}</td>
                        </tr>
                    `)}
                </tbody>
            </table>
        </div>
        <div class="alert alert-info mt-3">
            <i class="bi bi-info-circle me-1"></i>
            Click on any row to drill down and see detailed data
        </div>
    `;
    render(template, $('summary-results'));
};

const analyzeDiscrepancy = async (summaryItem) => {
    if (!provider) {
        await initLLM();
        if (!provider) throw new Error("LLM not configured");
    }
    
    const userPrompt = `Group: ${summaryItem.group}
Dataset 1 (${tabNames.tab1}) - ${summaryItem.tab1Rows.length} rows:
Sum Values: ${JSON.stringify(summaryItem.tab1Sums)}
Count Values: ${JSON.stringify(summaryItem.tab1Counts)}
Sample Data: ${JSON.stringify(summaryItem.tab1Rows.slice(0, 5), null, 2)}

Dataset 2 (${tabNames.tab2}) - ${summaryItem.tab2Rows.length} rows:
Sum Values: ${JSON.stringify(summaryItem.tab2Sums)}
Count Values: ${JSON.stringify(summaryItem.tab2Counts)}
Sample Data: ${JSON.stringify(summaryItem.tab2Rows.slice(0, 5), null, 2)}

${summaryItem.hasMismatch ? 'Analyze why these datasets show different aggregated values for this group.' : 'Analyze the consistency and patterns in these matching datasets for this group.'}`;

    try {
        const response = await fetch(`${provider.baseUrl}/chat/completions`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${provider.apiKey}` },
            body: JSON.stringify({
                model: currentModel,
                messages: [
                    {role:"system",content: SYSTEM_PROMPTS.discrepancyAnalysis(summaryItem.hasMismatch)},
                    {role:"user",content:userPrompt }
                ]
            }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error?.message || `HTTP ${response.status}`);
        return data.choices[0].message.content.trim();
    } catch (error) {
        console.error("LLM Analysis Error:", error);
        return `Analysis failed: ${error.message}`;
    }
};

const drillDown = async (summaryItem) => {
    render(html`
        <div class="mt-4 p-3 border rounded">
            <h6>Drill-Down: ${summaryItem.group}</h6>
            ${renderLoadingSpinner("AI is analyzing the data...")}
        </div>
    `, $('drill-down-results'));
    
    try {
        const analysis = await analyzeDiscrepancy(summaryItem);
        render(html`
            <div class="mt-4 p-3 border rounded">
                <h6>Drill-Down: ${summaryItem.group}</h6>
                <div class="alert ${summaryItem.hasMismatch ? 'alert-warning' : 'alert-success'} mb-3">
                    <h6><i class="bi bi-robot me-1"></i>AI Analysis</h6>
                    <p class="mb-0">${analysis}</p>
                </div>
                <div class="row">
                    ${renderDrillTable(summaryItem.tab1Rows, tabNames.tab1)}
                    ${renderDrillTable(summaryItem.tab2Rows, tabNames.tab2)}
                </div>
            </div>
        `, $('drill-down-results'));
    } catch (error) {
        render(html`
            <div class="mt-4 p-3 border rounded">
                <h6>Drill-Down: ${summaryItem.group}</h6>
                <div class="alert alert-danger">
                    <i class="bi bi-exclamation-triangle me-1"></i>
                    Failed to analyze data: ${error.message}
                </div>
            </div>
        `, $('drill-down-results'));
    }
};

const analyzeData = async () => {
    const file = $('file-input').files[0];
    if (!file) {
        bootstrapAlert({ body: "Please select a file", color: "warning" });
        return;
    }
    const btn = $('btn-analyze');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Processing...';
    try {
        const result = await processFile(file);
        tabData = result.tabData;
        tabNames = result.tabNames;
        btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Analyzing with AI...';
        columnMapping = await getColumnMapping();
        renderMetadata();
        showElements('metadata-section');
        renderAggregationControls();
        showElements('summary-section');
        bootstrapAlert({ body: "AI analysis complete! Date columns automatically detected and converted.", color: "success" });
    } catch (error) {
        bootstrapAlert({ body: `Error: ${error.message}`, color: "danger" });
    } finally {
        btn.disabled = false;
        btn.innerHTML = '<i class="bi bi-play-circle me-2"></i>Analyze Data with AI';
    }
};

// Event listeners
$('file-input').addEventListener('change', (e) => $('btn-analyze').disabled = !e.target.files.length);
$('btn-analyze').addEventListener('click', analyzeData);
$('btn-compare-summary').addEventListener('click', compareSummaries);
$('config-btn').addEventListener('click', () => initLLM(true));

document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-bs-theme-value]').forEach(button => {
        button.addEventListener('click', () => {
            document.documentElement.setAttribute('data-bs-theme', button.getAttribute('data-bs-theme-value'));
        });
    });
});