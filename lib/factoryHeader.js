const fs = require('node:fs');

const CLUB_NAME = 'Tribo de Davi';
const FACTORY_DOCUMENT_TITLE = 'Pedido de Uniformes (Fábrica)';
const COMPLETE_DOCUMENT_TITLE = 'Relatório Completo de Pedidos de Uniformes';
const FACTORY_SECTION_TITLE = 'Resumo por Tamanho';

const DEFAULT_COLORS = {
    accent: '#e50914',
    dark: '#141414',
    muted: '#666666'
};

const drawClubLogo = (doc, logoPath, x, y, width = 28) => {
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

const drawDocumentHeader = (doc, options = {}, documentTitle = FACTORY_DOCUMENT_TITLE, rightNote = '') => {
    const margin = Number.isFinite(options.margin) ? options.margin : 36;
    const colors = { ...DEFAULT_COLORS, ...(options.colors || {}) };

    const logoWidth = 28;
    const headerX = Math.max(16, margin - 18);
    const headerY = Math.max(14, margin - 20);
    const fullWidth = doc.page.width;

    // Timbre no canto superior esquerdo: logo (28pt) + "Tribo de Davi" em vermelho
    const logoDrawn = drawClubLogo(doc, options.logoPath, headerX, headerY, logoWidth);
    const brandX = logoDrawn ? headerX + logoWidth + 7 : headerX;
    doc.fillColor(colors.accent)
        .font('Helvetica-Bold')
        .fontSize(14)
        .text(CLUB_NAME, brandX, headerY + 8, { width: 150, lineBreak: false });

    // Título do tipo de documento centralizado na página
    doc.fillColor(colors.dark)
        .font('Helvetica-Bold')
        .fontSize(15)
        .text(documentTitle, 0, headerY + 7, { width: fullWidth, align: 'center', lineBreak: false });

    // Nota discreta à direita (usada apenas no relatório completo)
    if (rightNote) {
        const noteWidth = 170;
        doc.fillColor(colors.muted)
            .font('Helvetica')
            .fontSize(8)
            .text(rightNote, fullWidth - headerX - noteWidth, headerY + 11, {
                width: noteWidth,
                align: 'right',
                lineBreak: false
            });
    }

    // Traço preto separando o cabeçalho do conteúdo
    const dividerY = headerY + logoWidth + 8;
    doc.moveTo(headerX, dividerY)
        .lineTo(fullWidth - headerX, dividerY)
        .strokeColor(colors.dark)
        .lineWidth(1.2)
        .stroke();

    return dividerY + 14;
};

const drawFactoryLetterhead = (doc, options = {}) => {
    return drawDocumentHeader(doc, options, FACTORY_DOCUMENT_TITLE);
};

const drawCompleteHeader = (doc, options = {}) => {
    const generatedAtText = options.generatedAtText ?? '-';
    return drawDocumentHeader(doc, options, COMPLETE_DOCUMENT_TITLE, `Gerado em ${generatedAtText}`);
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
