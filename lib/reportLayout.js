const PDF_MARGIN = 36;
const PDF_FOOTER_RESERVE = 26;

const PDF_PAGE_OPTIONS = {
    size: 'A4',
    layout: 'landscape',
    margin: PDF_MARGIN,
    bufferPages: true,
    autoFirstPage: true
};

const COLORS = Object.freeze({
    accent: '#e50914',
    dark: '#141414',
    muted: '#666666',
    border: '#e2e2e2',
    zebra: '#fafafa',
    kpiBg: '#f7f7f7',
    totalBg: '#f2e6e7',
    tableHeadBg: '#1c1c1c',
    white: '#ffffff'
});

const EXCEL_LANDSCAPE_PAGE_SETUP = Object.freeze({
    orientation: 'landscape',
    paperSize: 9, // A4
    fitToWidth: 1,
    fitToHeight: 0
});

const EXCEL_DEFAULT_MARGINS = Object.freeze({
    left: 0.4,
    right: 0.4,
    top: 0.5,
    bottom: 0.5,
    header: 0.3,
    footer: 0.3
});

const buildColumns = (margin, pageWidth, specs) => {
    let allocated = 0;

    return specs.map((spec, index) => {
        const isLast = index === specs.length - 1;
        const w = isLast
            ? pageWidth - allocated
            : Math.round(pageWidth * spec.ratio * 100) / 100;
        const x = margin + allocated;
        allocated += w;

        return {
            key: spec.key,
            title: spec.title,
            x,
            w,
            align: spec.align || 'left'
        };
    });
};

const getFactoryColumns = (margin, pageWidth) => buildColumns(margin, pageWidth, [
    { key: 'model', title: 'Modelo', ratio: 0.28, align: 'left' },
    { key: 'size', title: 'Tamanho', ratio: 0.14, align: 'left' },
    { key: 'measurements', title: 'Medidas', ratio: 0.24, align: 'left' },
    { key: 'quantity', title: 'Quantidade', ratio: 0.16, align: 'right' },
    { key: 'total', title: 'Valor Total', ratio: 0.18, align: 'right' }
]);

const getDetailedColumns = (margin, pageWidth) => buildColumns(margin, pageWidth, [
    { key: 'protocol', title: 'Prot.', ratio: 0.085, align: 'left' },
    { key: 'person', title: 'Desbravador / Responsável', ratio: 0.265, align: 'left' },
    { key: 'phone', title: 'WhatsApp', ratio: 0.13, align: 'left' },
    { key: 'shirts', title: 'Camisas', ratio: 0.285, align: 'left' },
    { key: 'date', title: 'Data', ratio: 0.125, align: 'left' },
    { key: 'total', title: 'Total', ratio: 0.11, align: 'right' }
]);

const computeKpiBoxes = (margin, pageWidth, count, gap = 12) => {
    if (!Number.isInteger(count) || count <= 0) return [];
    const totalGaps = gap * (count - 1);
    const w = (pageWidth - totalGaps) / count;

    return Array.from({ length: count }, (_, index) => ({
        x: margin + index * (w + gap),
        w
    }));
};

const applyExcelLandscapeSetup = (ws) => {
    if (!ws || typeof ws !== 'object') return ws;
    ws['!pageSetup'] = { ...EXCEL_LANDSCAPE_PAGE_SETUP };
    ws['!margins'] = { ...EXCEL_DEFAULT_MARGINS };
    return ws;
};

const EXCEL_PAGE_SETUP_XML =
    `<pageSetup paperSize="${EXCEL_LANDSCAPE_PAGE_SETUP.paperSize}" ` +
    `orientation="${EXCEL_LANDSCAPE_PAGE_SETUP.orientation}" ` +
    `fitToWidth="${EXCEL_LANDSCAPE_PAGE_SETUP.fitToWidth}" ` +
    `fitToHeight="${EXCEL_LANDSCAPE_PAGE_SETUP.fitToHeight}"/>`;

const injectExcelLandscapePageSetup = (xlsxBuffer, xlsxLib) => {
    if (!xlsxBuffer || !xlsxLib || !xlsxLib.CFB) return xlsxBuffer;
    const cfb = xlsxLib.CFB.read(xlsxBuffer, { type: 'buffer' });
    let modified = false;

    for (let i = 0; i < cfb.FullPaths.length; i++) {
        if (!/xl\/worksheets\/sheet\d+\.xml$/i.test(cfb.FullPaths[i])) continue;
        const entry = cfb.FileIndex[i];
        let xml = Buffer.from(entry.content).toString('utf8');

        if (!xml.includes('<sheetPr')) {
            xml = xml.replace('<dimension', '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension');
            modified = true;
        }
        if (!xml.includes('<pageSetup')) {
            if (/<pageMargins\b[^>]*\/>/.test(xml)) {
                xml = xml.replace(/(<pageMargins\b[^>]*\/>)/, `$1${EXCEL_PAGE_SETUP_XML}`);
            } else if (xml.includes('<ignoredErrors')) {
                xml = xml.replace('<ignoredErrors', `${EXCEL_PAGE_SETUP_XML}<ignoredErrors`);
            } else {
                xml = xml.replace('</worksheet>', `${EXCEL_PAGE_SETUP_XML}</worksheet>`);
            }
            modified = true;
        }

        if (modified) {
            entry.content = Buffer.from(xml, 'utf8');
            entry.size = entry.content.length;
        }
    }

    if (!modified) return xlsxBuffer;
    return Buffer.from(xlsxLib.CFB.write(cfb, { type: 'buffer', fileType: 'zip', compression: true }));
};

module.exports = {
    PDF_PAGE_OPTIONS,
    PDF_MARGIN,
    PDF_FOOTER_RESERVE,
    COLORS,
    getFactoryColumns,
    getDetailedColumns,
    computeKpiBoxes,
    applyExcelLandscapeSetup,
    injectExcelLandscapePageSetup
};
