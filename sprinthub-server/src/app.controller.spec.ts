import { Test } from '@nestjs/testing';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';

describe('AppController', () => {
  it('returns public service identity without configuration secrets', async () => {
    const module = await Test.createTestingModule({
      controllers: [AppController],
      providers: [AppService],
    }).compile();
    expect(module.get(AppController).getInfo()).toEqual({
      name: 'sprinthub-server',
      apiVersion: 'v1',
    });
    await module.close();
  });
});
