const PDFDocument = require("pdfkit");
const QRCode = require("qrcode");

/**
 * Draws the official WorkLedger vector emblem matching frontend WorkLedgerLogo.js / icon.svg
 * Uses exact 48x48 coordinate geometry and WorkLedger dark charcoal + vivid orange palette
 */
function drawWorkLedgerVectorLogo(doc, x, y, scale = 1) {
    doc.save();
    doc.translate(x, y);
    doc.scale(scale);

    // Skull Cap Band / Lower Base (#171717 fill, #303030 stroke)
    doc.path("M12 21.5V27.5C12 32.2 16.8 35.8 24 35.8C31.2 35.8 36 32.2 36 27.5V21.5Z")
       .fillColor("#171717")
       .strokeColor("#303030")
       .lineWidth(1.6)
       .fillAndStroke();

    // Inner Depth Shadow (#0A0A0A)
    doc.path("M12.5 22C15.5 25.2 24 26.8 24 26.8C24 26.8 32.5 25.2 35.5 22V27.2C35.5 31.2 31 34.2 24 34.2C17 34.2 12.5 31.2 12.5 27.2V22Z")
       .fillColor("#0A0A0A")
       .fill();

    // Graduation Cap Rhombus (Right Facet: Vivid Orange Gradient)
    const capTopGrad = doc.linearGradient(4, 5, 44, 25)
        .stop(0, "#FF7900")
        .stop(1, "#FFA043");
    doc.polygon([24, 5], [44, 15], [24, 24.5])
       .fill(capTopGrad);

    // Graduation Cap Rhombus (Left Facet: Deep Orange Gradient)
    const capLeftGrad = doc.linearGradient(4, 15, 24, 25)
        .stop(0, "#D96300")
        .stop(1, "#FF7900");
    doc.polygon([24, 5], [4, 15], [24, 24.5])
       .fill(capLeftGrad);

    // Subtle Rim Light
    doc.moveTo(4, 15)
       .lineTo(24, 24.5)
       .lineTo(44, 15)
       .lineWidth(0.8)
       .strokeColor("#FFFFFF")
       .strokeOpacity(0.5)
       .stroke();
    doc.strokeOpacity(1);

    // Mortarboard Button
    doc.ellipse(24, 14.8, 2, 1.2)
       .fillColor("#FFFFFF")
       .fill();

    // Tassel Cord & Hanging Fob
    doc.path("M24 14.8C18 15.2 6.5 17.5 5.5 21.5V30")
       .lineWidth(1.6)
       .lineCap("round")
       .lineJoin("round")
       .strokeColor("#FFB36B")
       .stroke();

    doc.circle(5.5, 30, 1.6)
       .fillColor("#FFA043")
       .fill();

    // Verification Checkmark Badge (#111111 circle with #FF7900 stroke)
    doc.circle(28, 28.5, 9.5)
       .fillColor("#111111")
       .strokeColor("#FF7900")
       .lineWidth(1.6)
       .fillAndStroke();

    // Checkmark (#FF8C24 -> #FFFFFF gradient)
    const checkGrad = doc.linearGradient(22, 33, 35, 23)
        .stop(0, "#FF8C24")
        .stop(1, "#FFFFFF");
    doc.moveTo(22.5, 28.5)
       .lineTo(26.5, 32.5)
       .lineTo(34, 23.5)
       .lineWidth(2.8)
       .lineCap("round")
       .lineJoin("round")
       .stroke(checkGrad);

    doc.restore();
}

/**
 * Formats a Date object or string in unambiguous day-month-year form (e.g., "5 December 2026")
 */
function formatDate(dateVal) {
    if (!dateVal) return "N/A";
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return "N/A";
    return d.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "long",
        year: "numeric"
    });
}

/**
 * Generates an executive, professional academic certificate in Landscape A4 PDF format
 * @param {Object} certData Certificate payload
 * @returns {Promise<Buffer>} PDF Buffer
 */
async function generateCertificatePdf(certData) {
    return new Promise(async (resolve, reject) => {
        try {
            const {
                certificateNumber = "WL-2026-000000",
                studentName = "Student Name",
                registrationNumber = "N/A",
                department = "Academic Department",
                internshipTitle = "Workplace Internship Program",
                employerName = "Industry Partner Organization",
                startDate = null,
                endDate = null,
                totalHoursVerified = 0,
                creditsEarned = 0,
                evaluationScore = 0,
                issuedAt = new Date(),
                signatoryName = "Institutional Academic & Placement Directorate",
                signatoryDesignation = "Authorized University Signatory",
                verificationUrl = `${(process.env.FRONTEND_URL || process.env.CLIENT_URL || "http://localhost:3000").trim().replace(/\/+$/, "")}/verify-certificate/${certificateNumber}`
            } = certData;

            // Generate high-resolution QR code buffer
            const qrBuffer = await QRCode.toBuffer(verificationUrl, {
                type: "png",
                width: 140,
                margin: 1,
                color: {
                    dark: "#141414",
                    light: "#FFFFFF"
                }
            });

            // A4 Landscape dimensions: 841.89 x 595.28 points
            const doc = new PDFDocument({
                size: "A4",
                layout: "landscape",
                margin: 0,
                info: {
                    Title: `WorkLedger Certificate - ${certificateNumber}`,
                    Author: "WorkLedger Credential System",
                    Subject: `Internship Completion Certificate for ${studentName}`,
                    Keywords: "WorkLedger, Certificate, Internship, NEP 2020, Academic Credit"
                }
            });

            const buffers = [];
            doc.on("data", (chunk) => buffers.push(chunk));
            doc.on("end", () => resolve(Buffer.concat(buffers)));
            doc.on("error", (err) => reject(err));

            const W = 841.89;
            const H = 595.28;

            // 1. Crisp Certificate Background
            doc.rect(0, 0, W, H).fillColor("#F9FAF5").fill();

            // 2. Double Enterprise Borders (WorkLedger Charcoal + Vivid Orange)
            doc.rect(18, 18, W - 36, H - 36)
               .lineWidth(3)
               .strokeColor("#141414")
               .stroke();

            doc.rect(26, 26, W - 52, H - 52)
               .lineWidth(1)
               .strokeColor("#FF7900")
               .stroke();

            // Corner decorative squares
            const corners = [
                [26, 26],
                [W - 32, 26],
                [26, H - 32],
                [W - 32, H - 32]
            ];
            corners.forEach(([cx, cy]) => {
                doc.rect(cx - 2, cy - 2, 8, 8).fillColor("#FF7900").fill();
            });

            // 3. Top Decorative Header Bar
            doc.rect(30, 30, W - 60, 4).fillColor("#141414").fill();

            // 4. Brand Header with official 1:1 WorkLedger Logo
            drawWorkLedgerVectorLogo(doc, 48, 44, 1.15);

            // Brand typography on the left matching WorkLedgerLogo.js
            doc.font("Helvetica-Bold")
               .fontSize(20)
               .fillColor("#141414")
               .text("Work", 110, 48, { continued: true })
               .fillColor("#FF7900")
               .text("Ledger");

            doc.font("Helvetica-Bold")
               .fontSize(7.5)
               .fillColor("#D96300")
               .text("VERIFIED WORK. EARNED CREDIT.", 110, 71, { characterSpacing: 1.5 });

            // Right header badge: NEP 2020 Compliance & Registry
            doc.font("Helvetica-Bold")
               .fontSize(8)
               .fillColor("#141414")
               .text("NATIONAL EDUCATION POLICY (NEP) 2020 COMPLIANT", W - 330, 48, {
                   width: 280,
                   align: "right",
                   characterSpacing: 0.5
               });

            doc.font("Helvetica")
               .fontSize(7.5)
               .fillColor("#64748B")
               .text("OFFICIAL WORKPLACE LEARNING CREDENTIAL REGISTRY", W - 330, 62, {
                   width: 280,
                   align: "right",
                   characterSpacing: 0.3
               });

            // 5. Certificate Main Title
            doc.font("Helvetica-Bold")
               .fontSize(23)
               .fillColor("#141414")
               .text("CERTIFICATE OF INTERNSHIP COMPLETION", 40, 115, {
                   width: W - 80,
                   align: "center",
                   characterSpacing: 1.5
               });

            // Subtitle divider line
            const divW = 180;
            const divX = (W - divW) / 2;
            doc.moveTo(divX, 146).lineTo(divX + divW, 146).lineWidth(1.5).strokeColor("#FF7900").stroke();
            doc.circle(W / 2, 146, 3).fillColor("#141414").fill();

            // 6. Recipient Introduction
            doc.font("Helvetica-Oblique")
               .fontSize(12)
               .fillColor("#475569")
               .text("This official credential certifies that", 40, 160, {
                   width: W - 80,
                   align: "center"
               });

            // 7. Student Name
            doc.font("Helvetica-Bold")
               .fontSize(25)
               .fillColor("#141414")
               .text((studentName || "Student Name").toUpperCase(), 40, 185, {
                   width: W - 80,
                   align: "center",
                   characterSpacing: 0.8
               });

            // 8. Academic Credentials (Registration Number & Department)
            const deptClean = department
                ? (department.toLowerCase().startsWith("department of") ? department : `Department of ${department}`)
                : "";
            const deptText = deptClean ? ` | ${deptClean}` : "";
            doc.font("Helvetica")
               .fontSize(10.5)
               .fillColor("#334155")
               .text(`Registration No: ${registrationNumber || "N/A"}${deptText}`, 40, 218, {
                   width: W - 80,
                   align: "center"
               });

            // 9. Completion Achievement Narrative
            const startStr = startDate ? formatDate(startDate) : null;
            const endStr = endDate ? formatDate(endDate) : null;
            let datePhrase = "";
            if (startStr && startStr !== "N/A" && endStr && endStr !== "N/A") {
                datePhrase = `conducted from ${startStr} to ${endStr}`;
            } else if (endStr && endStr !== "N/A") {
                datePhrase = `completed on ${endStr}`;
            } else if (startStr && startStr !== "N/A") {
                datePhrase = `commenced on ${startStr}`;
            } else {
                datePhrase = `issued on ${formatDate(issuedAt)}`;
            }

            let narrativeY = 244;
            const contentW = W - 120;
            const contentX = 60;

            doc.font("Helvetica")
               .fontSize(11)
               .fillColor("#475569")
               .text("has successfully completed an accredited workplace internship program as", contentX, narrativeY, {
                   width: contentW,
                   align: "center"
               });
            narrativeY += 20;

            doc.font("Helvetica-Bold")
               .fontSize(15)
               .fillColor("#141414")
               .text(internshipTitle, contentX, narrativeY, {
                   width: contentW,
                   align: "center"
               });
            const titleH = doc.heightOfString(internshipTitle, { width: contentW });
            narrativeY += Math.max(titleH + 6, 22);

            const employerLine = employerName.startsWith("at ") ? employerName : `at ${employerName}`;
            doc.font("Helvetica-Bold")
               .fontSize(13)
               .fillColor("#D96300")
               .text(employerLine, contentX, narrativeY, {
                   width: contentW,
                   align: "center"
               });
            const empH = doc.heightOfString(employerLine, { width: contentW });
            narrativeY += Math.max(empH + 5, 20);

            doc.font("Helvetica")
               .fontSize(10)
               .fillColor("#475569")
               .text(datePhrase, contentX, narrativeY, {
                   width: contentW,
                   align: "center"
               });
            narrativeY += 20;

            // 10. Verified Metrics Showcase (3 Column Pill Cards)
            const boxY = Math.max(narrativeY + 8, 332);
            const boxW = 210;
            const boxH = 68;
            const gap = 20;
            const startBoxX = (W - (boxW * 3 + gap * 2)) / 2;

            // Box 1: Total Verified Hours
            doc.roundedRect(startBoxX, boxY, boxW, boxH, 8)
               .fillColor("#FFFFFF")
               .strokeColor("#CBD5E1")
               .lineWidth(1)
               .fillAndStroke();
            doc.rect(startBoxX, boxY, 4, boxH).fillColor("#141414").fill();

            const parsedHours = Number(totalHoursVerified);
            const verifiedHoursNum = (!isNaN(parsedHours) && parsedHours >= 0) ? parsedHours : 0;
            const hoursDisplay = `${verifiedHoursNum} Hours`;
            doc.font("Helvetica-Bold")
               .fontSize(17)
               .fillColor("#141414")
               .text(hoursDisplay, startBoxX + 16, boxY + 14);
            doc.font("Helvetica-Bold")
               .fontSize(8)
               .fillColor("#64748B")
               .text("VERIFIED WORK HOURS", startBoxX + 16, boxY + 38);
            doc.font("Helvetica")
               .fontSize(7.5)
               .fillColor("#94A3B8")
               .text("Supervisor Approved Log", startBoxX + 16, boxY + 50);

            // Box 2: Academic Credits Mapped
            const box2X = startBoxX + boxW + gap;
            doc.roundedRect(box2X, boxY, boxW, boxH, 8)
               .fillColor("#FFFFFF")
               .strokeColor("#CBD5E1")
               .lineWidth(1)
               .fillAndStroke();
            doc.rect(box2X, boxY, 4, boxH).fillColor("#FF7900").fill();

            const parsedCredits = Number(creditsEarned);
            const finalCredits = (!isNaN(parsedCredits) && parsedCredits >= 0) ? parsedCredits : 0;
            const creditsDisplay = `${finalCredits} Credits`;
            doc.font("Helvetica-Bold")
               .fontSize(17)
               .fillColor("#141414")
               .text(creditsDisplay, box2X + 16, boxY + 14);
            doc.font("Helvetica-Bold")
               .fontSize(8)
               .fillColor("#64748B")
               .text("NEP ACADEMIC CREDITS", box2X + 16, boxY + 38);
            doc.font("Helvetica")
               .fontSize(7.5)
               .fillColor("#94A3B8")
               .text("Faculty & Institutional Endorsement", box2X + 16, boxY + 50);

            // Box 3: Evaluation Score
            const box3X = box2X + boxW + gap;
            doc.roundedRect(box3X, boxY, boxW, boxH, 8)
               .fillColor("#FFFFFF")
               .strokeColor("#CBD5E1")
               .lineWidth(1)
               .fillAndStroke();
            doc.rect(box3X, boxY, 4, boxH).fillColor("#059669").fill();

            const numericScore = Number(evaluationScore);
            const scoreDisplay = (!isNaN(numericScore) && numericScore > 0)
                ? `${numericScore} / 100`
                : "Evaluated";
            const scoreFontSize = scoreDisplay.length > 8 ? 14 : 17;

            doc.font("Helvetica-Bold")
               .fontSize(scoreFontSize)
               .fillColor("#141414")
               .text(scoreDisplay, box3X + 16, boxY + (scoreFontSize === 14 ? 16 : 14), {
                   width: boxW - 24
               });
            doc.font("Helvetica-Bold")
               .fontSize(8)
               .fillColor("#64748B")
               .text("FINAL EVALUATION RATING", box3X + 16, boxY + 38);
            doc.font("Helvetica")
               .fontSize(7.5)
               .fillColor("#94A3B8")
               .text("Comprehensive Rubric Assessment", box3X + 16, boxY + 50);

            // 11. Security & Verification Footer Section
            const footerY = 430;

            // Left Block: Verification Identifiers
            doc.font("Helvetica-Bold")
               .fontSize(8.5)
               .fillColor("#141414")
               .text("CREDENTIAL METADATA", 50, footerY);

            doc.font("Helvetica")
               .fontSize(8)
               .fillColor("#475569")
               .text("Certificate No: ", 50, footerY + 16, { continued: true })
               .font("Helvetica-Bold")
               .fillColor("#141414")
               .text(certificateNumber);

            doc.font("Helvetica")
               .fontSize(8)
               .fillColor("#475569")
               .text(`Issue Date: ${formatDate(issuedAt)}`, 50, footerY + 30);

            doc.font("Helvetica")
               .fontSize(8)
               .fillColor("#475569")
               .text("Status: ", 50, footerY + 44, { continued: true })
               .font("Helvetica-Bold")
               .fillColor("#059669")
               .text("AUTHENTICATED & RECORDED");

            // Center Block: Institutional Signatory (clean typography, no unwanted horizontal signature line)
            const centerColX = 310;
            doc.font("Helvetica-Bold")
               .fontSize(7.5)
               .fillColor("#64748B")
               .text("AUTHORIZED SIGNATORY", centerColX, footerY + 14, {
                   width: 240,
                   align: "center",
                   characterSpacing: 1
               });

            doc.font("Helvetica-Bold")
               .fontSize(10.5)
               .fillColor("#141414")
               .text(signatoryName, centerColX, footerY + 30, { width: 240, align: "center" });

            doc.font("Helvetica")
               .fontSize(8.5)
               .fillColor("#475569")
               .text(signatoryDesignation, centerColX, footerY + 46, { width: 240, align: "center" });

            // Right Block: QR Code & Public Verification
            const qrX = W - 170;
            doc.image(qrBuffer, qrX, footerY - 12, { width: 72, height: 72 });

            doc.font("Helvetica-Bold")
               .fontSize(7.5)
               .fillColor("#141414")
               .text("SCAN TO VERIFY", qrX - 8, footerY + 64, { width: 88, align: "center" });

            doc.font("Helvetica")
               .fontSize(6)
               .fillColor("#64748B")
               .text("Official WorkLedger Registry", qrX - 18, footerY + 74, { width: 108, align: "center" });

            // Bottom accent bar matching brand orange
            doc.rect(30, H - 34, W - 60, 4).fillColor("#FF7900").fill();

            doc.end();
        } catch (err) {
            reject(err);
        }
    });
}

module.exports = {
    generateCertificatePdf,
    formatDate
};
