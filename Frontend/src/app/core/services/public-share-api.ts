import { HttpClient } from "@angular/common/http";
import { inject, Injectable } from "@angular/core";
import { firstValueFrom } from "rxjs";

import type { PublicProjectOpenResponse } from "../models/project-state";

@Injectable({ providedIn: "root" })
export class PublicShareApiService {
  private readonly http = inject(HttpClient);

  open(token: string): Promise<PublicProjectOpenResponse> {
    return firstValueFrom(
      this.http.get<PublicProjectOpenResponse>(
        `/api/public/shares/${encodeURIComponent(token)}`,
      ),
    );
  }

  downloadFile(token: string): Promise<Blob> {
    return firstValueFrom(
      this.http.get(`/api/public/shares/${encodeURIComponent(token)}/file`, {
        responseType: "blob",
      }),
    );
  }
}
