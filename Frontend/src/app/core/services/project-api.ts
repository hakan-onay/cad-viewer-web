import { HttpClient, HttpParams } from "@angular/common/http";
import { inject, Injectable } from "@angular/core";
import { firstValueFrom } from "rxjs";

import type {
  PageResponse,
  ProjectOpenResponse,
  ProjectSaveResponse,
  ProjectState,
  ProjectSummary,
} from "../models/project-state";

@Injectable({ providedIn: "root" })
export class ProjectApiService {
  private readonly http = inject(HttpClient);

  lastOpened(): Promise<ProjectOpenResponse> {
    return firstValueFrom(
      this.http.get<ProjectOpenResponse>("/api/projects/last-opened"),
    );
  }

  open(id: string): Promise<ProjectOpenResponse> {
    return firstValueFrom(
      this.http.get<ProjectOpenResponse>(`/api/projects/${id}`),
    );
  }

  list(page = 0, size = 20): Promise<PageResponse<ProjectSummary>> {
    const params = new HttpParams().set("page", page).set("size", size);
    return firstValueFrom(
      this.http.get<PageResponse<ProjectSummary>>("/api/projects", { params }),
    );
  }

  downloadFile(id: string): Promise<Blob> {
    return firstValueFrom(
      this.http.get(`/api/projects/${id}/file`, { responseType: "blob" }),
    );
  }

  create(
    file: File,
    projectName: string,
    state: ProjectState,
  ): Promise<ProjectOpenResponse> {
    const body = new FormData();
    body.append("file", file, file.name);
    body.append(
      "state",
      new Blob([JSON.stringify(state)], { type: "application/json" }),
    );
    const params = new HttpParams().set("projectName", projectName);
    return firstValueFrom(
      this.http.post<ProjectOpenResponse>("/api/projects", body, { params }),
    );
  }

  saveRevision(id: string, state: ProjectState): Promise<ProjectSaveResponse> {
    return firstValueFrom(
      this.http.post<ProjectSaveResponse>(
        `/api/projects/${id}/revisions`,
        state,
      ),
    );
  }

  delete(id: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`/api/projects/${id}`));
  }
}
