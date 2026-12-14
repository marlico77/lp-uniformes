/**
 * Utilitários de paginação segura para relatórios PDF (PDFKit).
 *
 * Previne páginas em branco extras de duas formas:
 * 1. `createPaginator` reserva espaço explícito para o rodapé (`footerReserve`)
 *    antes do limite inferior da página e evita quebrar página quando o cursor
 *    já está no topo de uma página recém-criada (`cursorY <= margin + 1`).
 * 2. `drawPageFooters` zera temporariamente `doc.page.margins.bottom` em cada
 *    página visitada com `switchToPage` e renderiza o rodapé com
 *    `lineBreak: false`, impedindo que o PDFKit crie uma página adicional
 *    implicitamente ao desenhar próximo à borda inferior.
 */

const createPaginator = (doc, { margin = 36, footerReserve = 26 } = {}) => {
    const getBottomLimit = () => doc.page.height - margin - footerReserve;

    const getContentTop = () => margin;

    const ensureSpace = (cursorY, neededHeight = 0, onNewPage) => {
        const needed = Math.max(0, Number(neededHeight) || 0);

        if (cursorY <= margin + 1) {
            return cursorY;
        }

        if (cursorY + needed > getBottomLimit()) {
            doc.addPage();
            const nextY = margin;
            if (typeof onNewPage === 'function') {
                const updatedY = onNewPage(nextY);
                if (typeof updatedY === 'number' && Number.isFinite(updatedY)) {
                    return updatedY;
                }
            }
            return nextY;
        }

        return cursorY;
    };

    return {
        getBottomLimit,
        getContentTop,
        ensureSpace
    };
};

const drawPageFooters = (doc, { margin = 36, pageWidth, muted = '#666666', mode = 'complete' } = {}) => {
    const range = doc.bufferedPageRange();
    const initialCount = range.count;

    for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        const prevBottom = doc.page.margins.bottom;
        const effectiveWidth = pageWidth ?? (doc.page.width - margin * 2);
        const footerY = doc.page.height - Math.max(20, margin - 14);
        const label = mode === 'factory'
            ? `Clube de Desbravadores Tribo de Davi — Página ${i + 1} de ${range.count}`
            : `Clube Tribo de Davi • Painel de Uniformes — Página ${i + 1} de ${range.count}`;

        doc.page.margins.bottom = 0;
        try {
            doc.fillColor(muted)
                .font('Helvetica')
                .fontSize(8)
                .text(label, margin, footerY, {
                    width: effectiveWidth,
                    align: 'center',
                    lineBreak: false
                });
        } finally {
            doc.page.margins.bottom = prevBottom;
        }
    }

    const afterRange = doc.bufferedPageRange();
    if (afterRange.count !== initialCount) {
        throw new Error(
            `Footer rendering unexpectedly changed page count from ${initialCount} to ${afterRange.count}`
        );
    }

    return afterRange.count;
};

module.exports = {
    createPaginator,
    drawPageFooters
};
