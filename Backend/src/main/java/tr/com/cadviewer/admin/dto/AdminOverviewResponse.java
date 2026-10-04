package tr.com.cadviewer.admin.dto;

public record AdminOverviewResponse(long companyCount, long activeCompanyCount, long userCount, long activeUserCount) {
}
