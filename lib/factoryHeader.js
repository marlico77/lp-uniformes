const fs = require('node:fs');

const CLUB_NAME = 'Clube de Desbravadores Tribo de Davi';
const COMPLETE_REPORT_SUBTITLE = 'Relatório Completo de Pedidos de Uniformes';
const FACTORY_SECTION_TITLE = 'Pedido de Uniformes';

const DEFAULT_COLORS = {
    accent: '#e50914',
    dark: '#141414',
    muted: '#666666'
};

const drawClubLogo = (doc, logoPath, x, y, width = 42) => {
    if (!logoPath || !fs.existsSync(logoPath)) {
        return false;
    }

    try {
        doc.image(logoPath, x, y, { width });
        return true;
    } catch {
        return false;
    }
};

const drawFactoryLetterhead = (doc, options = {}) => {
    const margin = Number.isFinite(options.margin) ? options.margin : 40;
    const pageWidth = Number.isFinite(options.pageWidth) ? options.pageWidth : doc.page.width - margin * 2;
    const colors = { ...DEFAULT_COLORS, ...(options.colors || {}) };

    const logoDrawn = drawClubLogo(doc, options.logoPath, margin, margin - 4, 42);
    const textX = logoDrawn ? margin + 52 : margin;
    const textWidth = Math.max(0, pageWidth - (textX - margin));

    doc.fillColor(colors.dark)
        .font('Helvetica-Bold')
        .fontSize(17)
        .text(CLUB_NAME, textX, margin + 8, { width: textWidth, lineBreak: false });

    const dividerY = margin + 44;
    doc.moveTo(margin, dividerY)
        .lineTo(margin + pageWidth, dividerY)
        .strokeColor(colors.accent)
        .lineWidth(1.5)
        .stroke();

    return margin + 54;
};

const drawCompleteHeader = (doc, options = {}) => {
    const margin = Number.isFinite(options.margin) ? options.margin : 40;
    const pageWidth = Number.isFinite(options.pageWidth) ? options.pageWidth : doc.page.width - margin * 2;
    const colors = { ...DEFAULT_COLORS, ...(options.colors || {}) };
    const generatedAtText = options.generatedAtText ?? '-';

    const logoDrawn = drawClubLogo(doc, options.logoPath, margin, margin - 4, 42);
    const textX = logoDrawn ? margin + 52 : margin;
    const textWidth = Math.max(0, pageWidth - (textX - margin));

    doc.fillColor(colors.dark)
        .font('Helvetica-Bold')
        .fontSize(16)
        .text(CLUB_NAME, textX, margin, { width: textWidth, lineBreak: false });

    doc.fillColor(colors.accent)
        .font('Helvetica-Bold')
        .fontSize(11)
        .text(COMPLETE_REPORT_SUBTITLE, textX, margin + 20, { width: textWidth, lineBreak: false });

    doc.fillColor(colors.muted)
        .font('Helvetica')
        .fontSize(8.5)
        .text(`Gerado em ${generatedAtText}`, textX, margin + 35, { width: textWidth, lineBreak: false });

    const dividerY = margin + 54;
    doc.moveTo(margin, dividerY)
        .lineTo(margin + pageWidth, dividerY)
        .strokeColor(colors.accent)
        .lineWidth(1.5)
        .stroke();

    return margin + 64;
};

const getKpisForMode = (summary, mode, formatBRL) => {
    const formatAmount = typeof formatBRL === 'function' ? formatBRL : (value) => String(value ?? 0);
    const data = summary || {};

    if (mode === 'factory') {
        return [
            { label: 'TOTAL DE CAMISAS', value: String(data.totalPieces ?? 0), highlight: false },
            { label: 'INFANTIL / ADULTO', value: `${data.infantilPieces ?? 0} / ${data.adultoPieces ?? 0}`, highlight: false },
            { label: 'VALOR TOTAL', value: formatAmount(data.totalAmount ?? 0), highlight: true }
        ];
    }

    return [
        { label: 'RESPOSTAS', value: String(data.totalOrders ?? 0), highlight: false },
        { label: 'TOTAL DE CAMISAS', value: String(data.totalPieces ?? 0), highlight: false },
        { label: 'INFANTIL / ADULTO', value: `${data.infantilPieces ?? 0} / ${data.adultoPieces ?? 0}`, highlight: false },
        { label: 'VALOR TOTAL', value: formatAmount(data.totalAmount ?? 0), highlight: true }
    ];
};

const getFactorySectionTitle = () => FACTORY_SECTION_TITLE;

module.exports = {
    drawFactoryLetterhead,
    drawCompleteHeader,
    getKpisForMode,
    getFactorySectionTitle
};
