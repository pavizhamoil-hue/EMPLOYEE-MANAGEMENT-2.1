import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '10mb' }));

// Lazy Google GenAI initializer
function getGenAI(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

// AI Staff Evaluation Endpoint
app.post('/api/ai/evaluate-staff', async (req, res) => {
  try {
    const { 
      employees = [], 
      tasks = [], 
      attendance = [], 
      meetings = [], 
      leaveRequests = [], 
      rectifications = [],
      evaluationScope = 'ALL', // 'ALL' or specific employee userId
      customPrompt = ''
    } = req.body;

    const ai = getGenAI();

    // Prepare structured context payload from database
    const staffDatabaseSummary = employees.map((emp: any) => {
      const empTasks = tasks.filter((t: any) => t.assignedToUserId === emp.userId);
      const completedTasks = empTasks.filter((t: any) => t.status === 'COMPLETED');
      const inProgressTasks = empTasks.filter((t: any) => t.status === 'IN_PROGRESS');
      const pendingTasks = empTasks.filter((t: any) => t.status === 'PENDING_ACCEPTANCE');
      
      let onTimeCount = 0;
      let evaluatedTasksCount = 0;
      completedTasks.forEach((t: any) => {
        if (t.approxCompletionDateTime && t.actualCompletedDateTime) {
          evaluatedTasksCount++;
          if (new Date(t.actualCompletedDateTime).getTime() <= new Date(t.approxCompletionDateTime).getTime()) {
            onTimeCount++;
          }
        }
      });
      const onTimeRate = evaluatedTasksCount > 0 
        ? Math.round((onTimeCount / evaluatedTasksCount) * 100) 
        : (completedTasks.length > 0 ? 100 : 0);

      const empAtt = attendance.filter((a: any) => a.userId === emp.userId);
      const presentDays = empAtt.filter((a: any) => a.status === 'PRESENT').length;
      const unauthorizedLeaves = empAtt.filter((a: any) => a.isUnauthorised || a.status === 'UNAUTHORISED_LEAVE').length;
      const totalOvertime = empAtt.reduce((sum: number, a: any) => sum + (Number(a.overtimeHours) || 0), 0);
      const totalHoursWorked = empAtt.reduce((sum: number, a: any) => sum + (Number(a.actualHoursWorked) || 0), 0);

      const empMeetings = meetings.filter((m: any) => m.attendees?.some((att: any) => att.userId === emp.userId));
      const attendedMeetings = empMeetings.filter((m: any) => 
        m.attendees?.some((att: any) => att.userId === emp.userId && (att.status === 'ATTENDED' || att.status === 'CONFIRMED'))
      ).length;

      const errorsAssigned = rectifications.filter((r: any) => r.targetEmployeeUserId === emp.userId);
      const errorsReportedBy = rectifications.filter((r: any) => r.requestedByUserId === emp.userId);

      const leavesTaken = leaveRequests.filter((l: any) => l.userId === emp.userId && l.status === 'APPROVED');
      const substituteCoverages = leaveRequests.filter((l: any) => l.substituteUserId === emp.userId && l.substituteApprovalStatus === 'ACCEPTED');

      return {
        userId: emp.userId,
        name: emp.name,
        department: emp.department,
        designation: emp.designation,
        role: emp.role,
        shiftId: emp.shiftId,
        joiningDate: emp.joiningDate,
        hourlyRate: emp.hourlyRate,
        taskMetrics: {
          totalAssigned: empTasks.length,
          completed: completedTasks.length,
          inProgress: inProgressTasks.length,
          pendingAcceptance: pendingTasks.length,
          onTimeDeliveryPercentage: onTimeRate,
        },
        attendanceMetrics: {
          daysPresent: presentDays,
          unauthorizedAbsences: unauthorizedLeaves,
          totalOvertimeHours: Number(totalOvertime.toFixed(2)),
          totalHoursWorked: Number(totalHoursWorked.toFixed(2)),
        },
        meetingMetrics: {
          totalScheduled: empMeetings.length,
          attended: attendedMeetings,
        },
        accuracyAndQualityMetrics: {
          voucherErrorsCaused: errorsAssigned.length,
          voucherErrorsAuditedOrReported: errorsReportedBy.length,
        },
        teamworkAndReliability: {
          approvedLeavesCount: leavesTaken.length,
          substituteTasksCoveredForOthers: substituteCoverages.length,
        }
      };
    });

    const targetStaffData = evaluationScope === 'ALL' 
      ? staffDatabaseSummary 
      : staffDatabaseSummary.filter((s: any) => s.userId === evaluationScope);

    // If Gemini API is available, generate thorough AI Evaluation
    if (ai) {
      const prompt = `
You are the Chief Talent & Operations Executive for "Pavizham Oil and Foods".
Conduct an in-depth, rigorous AI Staff Efficiency and Performance Evaluation based on our full relational database metrics provided below.

EVALUATION RULES & LEVELS:
You must grade each staff member with a calculated Efficiency Score (0-100) and assign them to one of the 5 official Employee Levels:
- Level 5: Master Performer / Exemplary (Score 90-100) - Flawless delivery, high punctuality, leadership, excellent error resolution.
- Level 4: Senior / Advanced Performer (Score 75-89) - Consistently high output, low error rate, dependable team coverage.
- Level 3: Proficient / Consistent Performer (Score 60-74) - Meets primary expectations, standard output, steady attendance.
- Level 2: Developing / Needs Guidance (Score 40-59) - Below expected speed/accuracy, noticeable task backlogs, or recurring voucher errors.
- Level 1: Critical / Underperforming (Score <40) - Unexcused absences, heavy task delays, poor quality sign-offs.

DATABASE SUMMARY FOR ALL RELEVANT STAFF:
${JSON.stringify(targetStaffData, null, 2)}

${customPrompt ? `SPECIFIC MANAGER FOCUS / INQUIRY: "${customPrompt}"` : ''}

Respond in clean JSON format matching this exact schema:
{
  "executiveSummary": "Overall enterprise analysis of Pavizham Oil & Foods staff performance, organizational health, and key operational bottlenecks.",
  "departmentSummaries": [
    {
      "department": "Department Name",
      "averageEfficiency": 85,
      "headcount": 2,
      "status": "Healthy / Needs Attention / High Risk",
      "summary": "Short department analysis"
    }
  ],
  "staffEvaluations": [
    {
      "userId": "string",
      "name": "string",
      "department": "string",
      "designation": "string",
      "efficiencyScore": 88,
      "level": 4,
      "levelTitle": "Level 4: Senior / Advanced Performer",
      "levelColor": "emerald | blue | amber | rose | purple",
      "strengths": ["string", "string"],
      "areasForImprovement": ["string", "string"],
      "workloadAndOvertimeAnalysis": "Detailed analysis of task volume and overtime vs output",
      "accuracyAndDisciplineAnalysis": "Evaluation of voucher accuracy, attendance, and meeting participation",
      "managementRecommendations": "Specific actionable next steps (promotion, bonus, mentoring, PIP, shift adjustment)",
      "readinessForLeadership": "High / Moderate / Developing / Not Applicable"
    }
  ],
  "topPerformers": ["userId1", "userId2"],
  "needsImmediateAttention": ["userId3"],
  "strategicRecommendations": [
    "Actionable operational improvement 1",
    "Actionable operational improvement 2",
    "Actionable operational improvement 3"
  ]
}
`;

      const response = await ai.models.generateContent({
        model: 'gemini-3.7-flash',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
        },
      });

      const responseText = response.text;
      if (responseText) {
        const parsed = JSON.parse(responseText);
        return res.json({ success: true, data: parsed, isAiGenerated: true });
      }
    }

    // Algorithmic Fallback if Gemini key is not configured or fails
    const evaluatedStaff = targetStaffData.map((staff: any) => {
      // Calculate weighted multi-factor score
      const taskScore = staff.taskMetrics.totalAssigned > 0 
        ? ((staff.taskMetrics.completed / staff.taskMetrics.totalAssigned) * 40) + (staff.taskMetrics.onTimeDeliveryPercentage * 0.2)
        : 50;
      
      const attendanceTotal = staff.attendanceMetrics.daysPresent + staff.attendanceMetrics.unauthorizedAbsences;
      const attendanceScore = attendanceTotal > 0 
        ? ((staff.attendanceMetrics.daysPresent / attendanceTotal) * 20)
        : 20;
      
      const errorPenalty = Math.min(20, staff.accuracyAndQualityMetrics.voucherErrorsCaused * 5);
      const meetingBonus = staff.meetingMetrics.totalScheduled > 0 
        ? ((staff.meetingMetrics.attended / staff.meetingMetrics.totalScheduled) * 10) 
        : 10;
      const substituteBonus = Math.min(10, staff.teamworkAndReliability.substituteTasksCoveredForOthers * 5);

      const rawScore = Math.max(10, Math.min(100, Math.round(taskScore + attendanceScore - errorPenalty + meetingBonus + substituteBonus)));
      
      let level = 3;
      let levelTitle = 'Level 3: Proficient / Consistent Performer';
      let levelColor = 'blue';

      if (rawScore >= 90) {
        level = 5;
        levelTitle = 'Level 5: Master Performer / Exemplary';
        levelColor = 'purple';
      } else if (rawScore >= 75) {
        level = 4;
        levelTitle = 'Level 4: Senior / Advanced Performer';
        levelColor = 'emerald';
      } else if (rawScore >= 55) {
        level = 3;
        levelTitle = 'Level 3: Proficient / Consistent Performer';
        levelColor = 'blue';
      } else if (rawScore >= 40) {
        level = 2;
        levelTitle = 'Level 2: Developing / Needs Guidance';
        levelColor = 'amber';
      } else {
        level = 1;
        levelTitle = 'Level 1: Critical / Underperforming';
        levelColor = 'rose';
      }

      return {
        userId: staff.userId,
        name: staff.name,
        department: staff.department,
        designation: staff.designation,
        efficiencyScore: rawScore,
        level,
        levelTitle,
        levelColor,
        strengths: [
          staff.taskMetrics.completed > 0 ? `Successfully closed ${staff.taskMetrics.completed} production tasks with ${staff.taskMetrics.onTimeDeliveryPercentage}% on-time rate.` : 'Active in department responsibilities.',
          staff.attendanceMetrics.totalOvertimeHours > 0 ? `Dedicated extra effort with ${staff.attendanceMetrics.totalOvertimeHours} hours of logged overtime.` : 'Maintains scheduled shift hours.',
          staff.teamworkAndReliability.substituteTasksCoveredForOthers > 0 ? `Provided active substitute task coverage for team members.` : 'Collaborates with department colleagues.'
        ],
        areasForImprovement: [
          staff.accuracyAndQualityMetrics.voucherErrorsCaused > 0 ? `Address ${staff.accuracyAndQualityMetrics.voucherErrorsCaused} voucher errors logged in rectification registry.` : 'Maintain strict zero-error threshold on accounting entries.',
          staff.attendanceMetrics.unauthorizedAbsences > 0 ? `Eliminate unexcused absences and ensure formal substitute handover before taking leave.` : 'Maintain proactive advance task estimation before accepting assignments.'
        ],
        workloadAndOvertimeAnalysis: `${staff.taskMetrics.totalAssigned} total tasks assigned (${staff.taskMetrics.completed} completed, ${staff.taskMetrics.inProgress} active). Logged ${staff.attendanceMetrics.totalOvertimeHours} hours of overtime.`,
        accuracyAndDisciplineAnalysis: `${staff.accuracyAndQualityMetrics.voucherErrorsCaused} error rectifications flagged. ${staff.attendanceMetrics.daysPresent} days present on record.`,
        managementRecommendations: level >= 4 
          ? 'Recommended for merit recognition and senior responsibility delegation.'
          : level === 3 
          ? 'Maintain steady progress and encourage cross-training in inventory and auditing.'
          : 'Schedule supervisory check-in, set weekly task checkpoints, and review data entry accuracy.',
        readinessForLeadership: level >= 4 ? 'High' : level === 3 ? 'Moderate' : 'Developing'
      };
    });

    return res.json({
      success: true,
      data: {
        executiveSummary: 'Automated staff evaluation computed from task on-time delivery, shift attendance, overtime duration, meeting participation, and data entry rectifications across Pavizham Oil & Foods staff.',
        departmentSummaries: [
          {
            department: 'All Departments',
            averageEfficiency: Math.round(evaluatedStaff.reduce((s: number, e: any) => s + e.efficiencyScore, 0) / Math.max(1, evaluatedStaff.length)),
            headcount: evaluatedStaff.length,
            status: 'Operational',
            summary: 'Comprehensive multi-database staff performance index.'
          }
        ],
        staffEvaluations: evaluatedStaff,
        topPerformers: evaluatedStaff.filter((e: any) => e.level >= 4).map((e: any) => e.userId),
        needsImmediateAttention: evaluatedStaff.filter((e: any) => e.level <= 2).map((e: any) => e.userId),
        strategicRecommendations: [
          'Enforce strict preliminary task estimation before work commencement to improve tracking fidelity.',
          'Review overtime patterns in operations and inventory bays to prevent fatigue-related discrepancies.',
          'Reward consistent Level 4 & Level 5 contributors with leadership roles in quarterly reviews.'
        ]
      },
      isAiGenerated: false
    });

  } catch (error: any) {
    console.error('Error in /api/ai/evaluate-staff:', error);
    return res.status(500).json({ 
      success: false, 
      error: error.message || 'Internal evaluation service error' 
    });
  }
});

// Vite middleware in dev or static files in production
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Pavizham Staff Management server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
