import { Injectable } from '@nestjs/common';

@Injectable()
export class AppService {
  getInfo() {
    return { name: 'sprinthub-server', apiVersion: 'v1' };
  }
}
